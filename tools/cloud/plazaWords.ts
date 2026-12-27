/**
 * ひろばの言葉の形をととのえる（v0.96.0）: チャットと おてがみ の言葉を、送る前に サーバーでそろえる。
 * v0.102.0: 言葉の中身（よくない言葉・連絡先）では、断らない
 */

// 改行・制御文字は空白に。続く空白は 1 つに。空・max 字（見た目の字）をこえたら null
export function tidyText(raw: string, max: number): string | null {
  // 見えない字（ゼロ幅・向きを変える印・ハングルの詰め物）は、抜く（空に見える言葉を防ぐ）
  const text = raw
    .replace(/[\p{Cf}\u115f\u1160\u3164\uffa0]/gu, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f\s]+/g, ' ')
    .trim();
  if (text === '' || [...text].length > max) return null;
  return text;
}
