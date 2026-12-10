// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Fake "click Allow" pages. A page asks for permission to send notifications
 * and tells the person that pressing Allow proves they are not a robot, opens
 * the video or starts the download. Once allowed, the site can send fake virus
 * alerts, prize messages and scam links straight to the desktop, even after
 * the tab is closed (push-notification abuse; Malwarebytes, Infoblox "Vane
 * Viper", Push Security research).
 *
 * The text alone is not enough: the extension only warns when the page also
 * really asked for the permission (`Notification.requestPermission` or
 * `PushManager.subscribe` while the permission was not decided yet). An
 * article that describes this trick does not ask.
 *
 * Input: page text in lower case. Pure; no DOM access.
 */

/** Words between the button word and the bait stay inside one sentence. */
const GAP = '[^.!?\\n]{0,60}';

/** Cookie banners say "Allow all" or "Allow cookies"; those are not this trick. */
const NOT_COOKIES = '(?!\\s*(?:all\\b|cookies|selected|selection|essential|necessary|required))';

const lure = (verbs: string, allow: string, bait: string): RegExp => new RegExp(`(?:${verbs})[^.!?\\n]{0,15}["'“”«»„ ]?(?:${allow})${NOT_COOKIES}["'“”«»]?${GAP}(?:${bait})`);

const PUSH_LURES: readonly RegExp[] = [
  // en: "Click Allow to verify that you are not a robot", "Press Allow to watch the video", "Tap Allow if you are 18+"
  lure('\\bclick|\\bpress|\\btap|\\bhit|\\bselect|\\bchoose', '\\ballow\\b', 'not a robot|\\bhuman\\b|\\brobot|\\b18\\b|over 18|\\badult|\\bwatch|\\bplay\\b|\\bvideo|\\bstream|\\bdownload|\\bcontinue|\\baccess|close this|\\bverify|\\bconfirm|captcha|\\bprove'),
  // en, reason first: "To close this window, click Allow", "If you are not a robot, press Allow"
  new RegExp(`(?:to close this|to continue|to watch|to play|to download|to verify|to confirm|not a robot|if you are (?:human|18|over 18))[^.!?\\n]{0,40}\\b(?:click|press|tap|hit)\\b[^.!?\\n]{0,5}["'“”]?allow\\b${NOT_COOKIES}`),
  // en: "Allow notifications to continue"
  /\ballow\b[^.!?\n]{0,10}\bnotifications?\b[^.!?\n]{0,30}\bto\b[^.!?\n]{0,20}(?:continue|watch|verify|confirm|download|access|play|not a robot|human)/,
  // es
  lure('haga clic|haz clic|\\bclic\\b|\\bpulse\\b|\\bpulsa\\b|presione|presiona|\\btoque\\b|\\btoca\\b', '\\bpermitir\\b', 'robot|humano|\\b18\\b|mayor de edad|\\bver\\b|v[ií]deo|descargar|continuar|acceder|verificar|confirmar'),
  // fr
  lure('cliquez|clique[rz]?\\b|appuyez|touchez', '\\bautoriser\\b', 'robot|humain|\\b18\\b|majeur|regarder|vid[ée]o|t[ée]l[ée]charger|continuer|acc[ée]der|v[ée]rifier|confirmer'),
  // pt
  lure('\\bclique\\b|\\btoque\\b|pressione|\\baperte\\b', '\\bpermitir\\b', 'rob[ôo]|humano|\\b18\\b|maior de idade|assistir|v[íi]deo|baixar|continuar|acessar|verificar|confirmar'),
  // id
  lure('\\bklik\\b|\\btekan\\b|\\bketuk\\b', '\\bizinkan\\b|\\bbolehkan\\b|\\ballow\\b', 'robot|manusia|\\b18\\b|dewasa|tonton|video|unduh|lanjut|akses|verifikasi|konfirmasi'),
  // de: "Klicken Sie auf Zulassen, um zu bestätigen, dass Sie kein Roboter sind"
  lure('klicken|klicke|tippen|tippe|dr[üu]cken|dr[üu]cke', '(?<!alle\\s)\\b(?:zulassen|erlauben)\\b', 'roboter|mensch|\\b18\\b|vollj[äa]hrig|ansehen|video|herunterladen|fortfahren|weiter|zugriff|best[äa]tigen|verifizieren'),
];

/** True when lower-cased page text tells the person to press Allow for a made-up reason. */
export function hasPushLure(lowerText: string): boolean {
  const text = lowerText.length > 50_000 ? lowerText.slice(0, 50_000) : lowerText;
  return PUSH_LURES.some((re) => re.test(text));
}
