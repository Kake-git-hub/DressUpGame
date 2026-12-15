/**
 * ひろばの言葉の点検（v0.96.0）: チャットと おてがみ の言葉を、送る前に サーバーで確かめる。
 *
 * - tidyText: 形をととのえる（改行は空白に・前後を切る・長すぎれば断る）
 * - badText: 送れない言葉か（NG ワードの表・連絡先に見える物）
 *
 * 表は、言いかえ・当て字には弱い。最後の守りは、通報と作者の目（設計書 5 章）。表を直したら、載せ直す
 */

// 改行・制御文字は空白に。続く空白は 1 つに。空・max 字（見た目の字）をこえたら null
export function tidyText(raw: string, max: number): string | null {
  // 見えない字（ゼロ幅・向きを変える印・ハングルの詰め物）は、抜く（空に見える言葉・NG ワードの間に はさむ のを防ぐ）
  const text = raw
    .replace(/[\p{Cf}\u115f\u1160\u3164\uffa0]/gu, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f\s]+/g, ' ')
    .trim();
  if (text === '' || [...text].length > max) return null;
  return text;
}

const KATAKANA = /[ァ-ヶ]/g;
// そろえる: 全角 → 半角（NFKC）・小文字・カタカナ → ひらがな・空白と記号を除く・同じ字の 3 つ以上の続きを 1 つに
export function fold(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(KATAKANA, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[^\p{L}\p{N}ー]/gu, '')
    .replace(/(.)\1{2,}/gu, '$1')
    .replace(/ー{2,}/g, 'ー');
}
// のばす音・小さい「っ」を抜いた形（「ばーか」「ばっか」→「ばか」）
const squeeze = (folded: string) => folded.replace(/[ーっ〜~]/g, '');

// 短い言葉: ほかの言葉の一部に入りやすいので、ひとかたまり（全体・空白や記号で区切った 1 つ）が、その言葉（＋よくある語尾）のときだけ断る
const SHORT_WORDS = ['しね', 'ばか', 'あほ', 'くず', 'かす', 'ごみ', 'うざい', 'きもい', 'ぶす', 'でぶ', 'ちび', 'はげ', 'くそ', 'だまれ', 'きえろ', 'ころす', 'えろ', 'えっち', 'ちんこ', 'まんこ', 'うんこ', 'ぱんつ', 'おっぱい', 'せっくす', 'fuck', 'shit', 'sex', 'kill', 'die', '死ね', '殺す', '馬鹿', '阿呆', '消えろ', '黙れ', '糞', '屑'];
const ENDINGS = ['', 'よ', 'ね', 'だ', 'だよ', 'だね', 'め', 'やろう', 'じゃん', 'な', 'ぞ'];
// 長い言葉: どこに入っていても断る
const LONG_WORDS = ['しんでしまえ', 'しんじゃえ', 'ころしてやる', 'ぶっころ', 'きもちわるい', 'だいきらい', 'しねばいい', 'きえてしまえ', 'うざいんだよ', 'じさつ', 'れいぷ', 'せっくす', 'おっぱい', 'あだると', 'はだかの', 'ぬいで', 'じゅうしょおしえ', 'でんわばんごう', 'らいんおしえ', 'らいんこうかん', 'いんすたおしえ', 'あいでぃーおしえ', 'どこにすんで', 'がっこうどこ', 'あおうよ', 'ふたりであ', 'しゃしんおくって', 'fuckyou', 'bitch', 'porn', '死んでしまえ', '死んじゃえ', '殺してやる', 'ぶっ殺', '気持ち悪い', '気持ちわるい', '大嫌い', '大きらい', '死ねばいい', '消えてしまえ', '自殺', '裸の', '脱いで', '住所教え', '住所おしえ', 'じゅうしょ教え', '電話番号', 'らいん教え', 'らいん交換', 'lineおしえ', 'line教え', 'lineこうかん', 'line交換', 'いんすた教え', 'instaおしえ', 'insta教え', 'idおしえ', 'id教え', 'どこに住んで', '学校どこ', '会おうよ', '二人であ', '二人で会', '2人であ', '2人で会', 'ふたりで会', '写真送って', '写真おくって', 'しゃしん送って'];

const SQUEEZED_SHORT = SHORT_WORDS.map(squeeze);
const SQUEEZED_LONG = LONG_WORDS.map(squeeze);

// 連絡先に見える物: URL・@ID・メール・6 けた以上続く数字（空白 - ー . で区切っても）
const LINK = /https?:\/\/|www\.|[a-z0-9-]+\.(com|net|jp|org|io|me|gg|tv|ly|co)(\b|\/)/i;
const AT_ID = /@[a-z0-9_.]{3,}/i;
const MAIL = /[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}/i;
const DIGITS = /\d(?:[\s\-ー.．・]*\d){5,}/;

function contact(text: string): boolean {
  const plain = text.normalize('NFKC');
  return LINK.test(plain) || AT_ID.test(plain) || MAIL.test(plain) || DIGITS.test(plain);
}

export function badText(text: string): boolean {
  if (contact(text)) return true;
  const whole = squeeze(fold(text));
  if (SQUEEZED_LONG.some((word) => whole.includes(word))) return true;
  const parts = [whole, ...text.split(/[^\p{L}\p{N}ー〜~]+/u).map((part) => squeeze(fold(part)))];
  return parts.some((part) => part !== '' && SQUEEZED_SHORT.some((word) => part.startsWith(word) && ENDINGS.includes(part.slice(word.length))));
}
