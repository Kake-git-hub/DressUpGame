// 英語の辞書（英語を選んだときだけ読む）
import type { Dict } from '../t';
import items from './items';
import screens from './screens';
import server from './server';
import themes from './themes';
import words from './words';

export const EN: Dict = { ...items, ...themes, ...server, ...words, ...screens };
