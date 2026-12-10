// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Pages that get a security code relayed to a criminal (engine 0.1.25 rules `page.code-relay.*`):
 *
 * - a fake "verify to view the photo" or vote page that shows a code to type into WhatsApp or
 *   Telegram. The code links the page owner's browser as a new device ("GhostPairing", Gen Digital,
 *   December 2025);
 * - a toll, parcel or shop page that asks for "the code your bank sent". On such pages the code
 *   usually adds the card to the criminal's phone wallet (Lighthouse and similar kits);
 * - a fake support page that wants a code "to close the case". The code signs them in to your account.
 *
 * The engine does the judging and stays quiet on the companies' own sites. This file holds the cheap
 * pieces the content script and the service worker share. Pure; no DOM access.
 */

/** A word for "code" in the languages the engine's rules cover. */
const CODE_WORD = /\b(?:code|codes|código|codigo|kode|codice|otp|passcode)\b|कोड|ओटीपी|کوڈ|رمز|الكود/;

/** Something a relayed code is for: a chat app, a bank or a card, a toll or parcel payment, or a support case. */
const ANCHOR = /whatsapp|telegram|\bsignal\b|واتساب|تيليجرام|व्हाट्सएप|टेलीग्राम|واٹس ایپ|ٹیلیگرام|\bbank|\bbanco\b|\bbanque\b|\bbanca\b|बैंक|بینک|البنك|بنكك|مصرف|\b(?:case|ticket|dispute|claim|caso|chamado|protocolo|dossier|litige|kasus|tiket|fall|vorgang|pratica)\b|केस|کیس|القضية|\b(?:tolls?|parcel|package|redelivery|customs|e-?zpass|card ?number|peaje|paquete|tarjeta|pedágio|portagem|encomenda|cartão|péage|colis|carte|paket|kartu|maut|karte|pacco|pedaggio|carta)\b/;

/** True when lower-cased page text could hold a code-relay request. Only decides whether to ask the engine. */
export function hasCodeRelayHint(lowerText: string): boolean {
  const text = lowerText.length > 50_000 ? lowerText.slice(0, 50_000) : lowerText;
  return CODE_WORD.test(text) && ANCHOR.test(text);
}

/** What a field says about itself. */
export interface FieldInfo {
  tag: string;
  type: string;
  autocomplete: string;
  name: string;
  id: string;
  placeholder: string;
  label: string;
  inputMode: string;
  maxLength: number;
}

const CODE_NAME = /(?:^|[^a-z])(?:otp|one[-_ ]?time|passcode|sms[-_ ]?code|verification[-_ ]?code|verify[-_ ]?code|auth(?:entication)?[-_ ]?code|confirm(?:ation)?[-_ ]?code|code)(?:$|[^a-z])|código|codigo|kode|codice|कोड|کوڈ|رمز/;

/** Is this a field that takes a one-time code? A card's security code (CVV) is not. */
export function isCodeField(f: FieldInfo): boolean {
  if (f.tag !== 'input') return false;
  const type = f.type.toLowerCase();
  if (type !== '' && type !== 'text' && type !== 'tel' && type !== 'number' && type !== 'password') return false;
  const auto = f.autocomplete.toLowerCase();
  if (auto.includes('one-time-code')) return true;
  if (auto.includes('cc-csc') || auto.includes('cc-number')) return false;
  const words = `${f.name} ${f.id} ${f.placeholder} ${f.label}`.toLowerCase();
  if (/\b(?:cvv|cvc|csc|card|postal|post code|postcode|zip|promo|coupon|discount|voucher|gift)\b/.test(words)) return false;
  if (CODE_NAME.test(words)) return true;
  // A short field for digits only, such as one box of a six-box code entry.
  return f.inputMode.toLowerCase() === 'numeric' && f.maxLength >= 1 && f.maxLength <= 8 && /\b(?:digit|code|pin)\b/.test(words);
}

/** link: a code to type into a chat app; app: the code a chat app sent you; bank: the bank's or card code; case: a code "to close the case". */
export type CodeRelayKind = 'link' | 'app' | 'bank' | 'case';

export interface CodeRelayFinding {
  kind: CodeRelayKind;
  /** A combination rule fired: the page tells the whole story, not just one sentence. */
  combo: boolean;
}

const COMBO_KINDS: ReadonlyArray<readonly [string, CodeRelayKind]> = [
  ['page.combo.code-relay-link', 'link'],
  ['page.combo.code-relay-phone', 'link'],
  ['page.combo.code-relay-app', 'app'],
  ['page.combo.code-relay-bank', 'bank'],
  ['page.combo.code-relay-card-otp', 'bank'],
  ['page.combo.code-relay-case', 'case'],
];
const CLUE_KINDS: ReadonlyArray<readonly [string, CodeRelayKind]> = [
  ['page.code-relay.link-code', 'link'],
  ['page.code-relay.app-code', 'app'],
  ['page.code-relay.bank-code', 'bank'],
  ['page.code-relay.case-code', 'case'],
];

/** Which code-relay story the engine's findings tell, if any. A combination counts before a single sentence. */
export function codeRelayOf(ruleIds: readonly string[]): CodeRelayFinding | null {
  for (const [id, kind] of COMBO_KINDS) if (ruleIds.includes(id)) return { kind, combo: true };
  for (const [id, kind] of CLUE_KINDS) if (ruleIds.includes(id)) return { kind, combo: false };
  return null;
}
