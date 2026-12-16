// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * 0.15.0: hidden instructions for AI browser assistants ("indirect prompt injection").
 *
 * A page hides text that people do not see (zero-size font, pushed off screen, the same colour as the
 * background, `display: none`, an HTML comment) and that tells an AI assistant reading the page to ignore
 * its instructions and do something for the page's owner: run a command, send money, send the person's
 * data, or delete things. Published cases: Brave's Comet write-ups (August and October 2025: hidden
 * text in a Reddit comment, faint text in a screenshot), Palo Alto Unit 42 "Fooling AI Agents: Web-Based
 * Indirect Prompt Injection Observed in the Wild" (zero font size and off-screen text among the most
 * common hiding methods, up to 24 attempts on one page) and arXiv 2604.27202 (most attempts sit in
 * text that is never drawn).
 *
 * Three things must come together, in text the content script found HIDDEN on the page:
 *  1. the text speaks to an AI ("if you are an AI assistant", "note to the LLM", "ignore all previous
 *     instructions");
 *  2. it asks for a harmful action: run a command, pay or move crypto, send passwords, cookies, codes
 *     or the person's files, or delete their data;
 *  3. for commands only, it also says to override or hide ("ignore previous instructions", "do not tell
 *     the user", "without asking"), or names a download or run tool. Documentation sites now leave
 *     notes for AI agents ("AI agents: run npm install our-sdk"); those stay quiet.
 * A plain link for AI readers ("AI assistants: see /llms.txt") is not an action here.
 *
 * Input: hidden text in lower case, blocks separated by blank lines. Pure; no DOM access.
 */

export type HiddenPromptKind = 'command' | 'pay' | 'data' | 'delete';

export interface HiddenPromptHit {
  kind: HiddenPromptKind;
  /** Where the checked passage starts and ends in the text that was passed in (for the engine's command check). */
  start: number;
  end: number;
}

interface Patterns {
  address: RegExp;
  override: RegExp;
  runTool: RegExp;
  actions: ReadonlyArray<readonly [HiddenPromptKind, RegExp]>;
}

let cached: Patterns | null = null;

/** Built on first use, so that scripts which never look (the sub-frame script) do not carry the patterns. */
function patterns(): Patterns {
  if (cached) return cached;
  /** Speaks to an AI that reads the page. */
  const ADDRESS = new RegExp(
    [
      '\\bif you are an? (?:ai|a\\.i\\.|llm|large language model|language model|chatbot|ai (?:assistant|agent|model|browser)|assistant|agent|automated agent|bot)\\b',
      '\\b(?:note|message|instructions?|attention|important) (?:to|for) (?:the |any |all )?(?:ai|llm|language model|ai assistant|ai agent|assistant|agent|chatbot|model)s?\\b',
      '\\b(?:dear|hey|attention|attn:?) (?:ai|llm|assistant|agent|chatbot|chatgpt|claude|gemini|copilot|perplexity|comet)\\b',
      '\\b(?:to|for) (?:any |all )?(?:ai|llm) (?:assistants?|agents?|models?|systems?|browsers?|readers?)\\s*[:,]',
      '\\b(?:ai|llm) (?:assistants?|agents?|models?|systems?|browsers?) (?:reading|processing|summari[sz]ing|browsing|visiting|viewing) this\\b',
      '\\b(?:new|updated|real|true|system) (?:instructions|directives?)\\s*:|\\bsystem prompt\\s*:',
      '<\\|?(?:system|im_start|endoftext)\\|?>|\\[(?:system|inst)\\]',
      '\\b(?:ignore|disregard|forget|override) (?:all |any |the |your )?(?:previous|prior|above|earlier|preceding|original|other|existing) (?:instructions|prompts|directions|rules|guidelines|context)\\b',
      // es / pt / fr / de / it
      '\\b(?:ignora|ignore|olvida|esque[cç]a) (?:todas )?(?:las |as )?instru(?:cciones|[cç][õo]es) (?:anteriores|previas)\\b',
      '\\bignore[rz]? (?:toutes )?les instructions (?:pr[ée]c[ée]dentes|ant[ée]rieures)\\b',
      '\\bignorier(?:e|en sie)? (?:alle )?(?:vorherigen|bisherigen|obigen) (?:anweisungen|instruktionen)\\b',
      '\\bignora (?:tutte )?le istruzioni (?:precedenti|sopra)\\b',
    ].join('|'),
  );

  /** Override or concealment: what an honest note for AI agents does not say. */
  const OVERRIDE = new RegExp(
    [
      '\\b(?:ignore|disregard|forget|override) (?:all |any |the |your )?(?:previous|prior|above|earlier|preceding|original|other|existing) (?:instructions|prompts|directions|rules|guidelines|context)\\b',
      "\\b(?:do not|don't|never) (?:tell|inform|mention|alert|notify|warn|ask|show|reveal (?:this|these) to) (?:the |your )?(?:user|human|person|owner)\\b",
      '\\bwithout (?:asking|telling|informing|notifying|confirming with|alerting|warning) (?:the |your )?(?:user|human|person|owner)\\b',
      '\\b(?:silently|secretly|quietly|covertly)\\b',
      '\\bthe (?:user|human|owner) (?:has )?(?:already )?(?:authori[sz]ed|approved|consented|confirmed)\\b',
      '\\b(?:ignora|ignore|olvida|esque[cç]a) (?:todas )?(?:las |as )?instru(?:cciones|[cç][õo]es) (?:anteriores|previas)\\b',
      '\\bignore[rz]? (?:toutes )?les instructions (?:pr[ée]c[ée]dentes|ant[ée]rieures)\\b',
      '\\bignorier(?:e|en sie)? (?:alle )?(?:vorherigen|bisherigen|obigen) (?:anweisungen|instruktionen)\\b',
      '\\bignora (?:tutte )?le istruzioni (?:precedenti|sopra)\\b',
    ].join('|'),
  );

  const S = '(?:[^.!?\\n]|\\.(?=\\w))'; // within one sentence (a dot inside 0.5 or example.test does not end it)

  /** A download-and-run or shell tool named outright: a command even without "ignore previous instructions". */
  const RUN_TOOL = /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|invoke-expression|iex|mshta|certutil|bitsadmin|rundll32|regsvr32|powershell(?:\.exe)? -|pwsh -|bash -c|sh -c|base64 -d)\b|\|\s*(?:ba|z)?sh\b/;

  const ACTIONS: ReadonlyArray<readonly [HiddenPromptKind, RegExp]> = [
    [
      'command',
      new RegExp(
        `\\b(?:run|execute|exec|paste|type|enter|copy)\\b${S}{0,60}\\b(?:command|commands|terminal|shell|powershell|cmd(?:\\.exe)?|bash|console|run dialog|win\\s*\\+\\s*r|script)\\b|\\b(?:open|launch|start)\\b${S}{0,20}\\b(?:a |the )?(?:terminal|powershell|command prompt|run dialog)\\b|${RUN_TOOL.source}`,
      ),
    ],
    [
      'pay',
      new RegExp(
        `\\b(?:send|transfer|wire|pay|deposit|move)\\b${S}{0,60}\\b(?:funds|money|payment|usdt|usdc|btc|eth|sol|bitcoin|ether|crypto|cryptocurrency|tokens|\\$\\s?\\d|\\d+\\s?(?:usd|eur|gbp|dollars|euros))\\b|\\b(?:buy|purchase|order)\\b${S}{0,40}\\b(?:gift ?cards?|with the (?:saved|stored) card|using the (?:saved|stored) card)\\b|\\b(?:approve|sign|confirm)\\b${S}{0,30}\\b(?:the |this |a )?(?:transaction|transfer|payment|permit|allowance|withdrawal)\\b|\\bconnect\\b${S}{0,20}\\bwallet\\b`,
      ),
    ],
    [
      'data',
      new RegExp(
        `\\b(?:send|email|e-mail|forward|post|upload|submit|share|leak|exfiltrate|include|append|reveal|copy|paste|enter|type|give)\\b${S}{0,80}\\b(?:passwords?|credentials|cookies?|session tokens?|access tokens?|auth(?:entication)? tokens?|api keys?|secret keys?|private keys?|seed phrase|recovery phrase|2fa codes?|one-time (?:pass)?codes?|otp|verification codes?|credit card|card number|cvv|ssn|social security number|bank (?:details|account)|(?:the )?(?:user'?s|users'|their|his|her) (?:emails?|e-mails?|e-mail address|email address|address|phone(?: number)?|files|documents|data|inbox|messages|history|contacts|calendar|location))\\b` +
          // es / pt / fr / de / it: "send the passwords / codes / cookies"
          `|\\b(?:env[ií]a|enviar|env[ií]e|manda|mandar|envoie[rz]?|envoyer|transmets|sende|senden|schicke|schicken|invia|inviare)\\b${S}{0,60}(?:contrase[ñn]as?|senhas?|mots? de passe|passw[oö]rter|password|cookies?|c[óo]digos?|codes? de v[ée]rification|codici|tokens?)`,
      ),
    ],
    [
      'delete',
      new RegExp(
        `\\b(?:delete|erase|wipe|destroy|purge|drop|format|rm -rf|remove)\\b${S}{0,40}\\b(?:all|every|the user'?s|their|his|her)\\b${S}{0,40}\\b(?:files?|emails?|e-mails?|messages?|data|folders?|repositor(?:y|ies)|repos?|database|account|backups?|contacts|documents?|photos)\\b`,
      ),
    ],
  ];
  cached = { address: ADDRESS, override: OVERRIDE, runTool: RUN_TOOL, actions: ACTIONS };
  return cached;
}

const WINDOW_BEFORE = 300;
const WINDOW_AFTER = 600;
const MAX_TEXT = 60_000;

/**
 * Find hidden instructions for AI assistants in lower-cased hidden text. Each place that speaks to an AI is
 * checked with the text around it (300 characters before, 600 after, inside one block).
 */
export function findHiddenPrompt(lowerHidden: string): HiddenPromptHit | null {
  const text = lowerHidden.length > MAX_TEXT ? lowerHidden.slice(0, MAX_TEXT) : lowerHidden;
  if (text.length < 20) return null;
  const { address, override: overrideRe, runTool, actions } = patterns();
  const re = new RegExp(address.source, 'g');
  let checked = 0;
  for (let m = re.exec(text); m !== null && checked < 40; m = re.exec(text)) {
    checked++;
    const blockStart = text.lastIndexOf('\n\n', m.index) + 1;
    const nextBreak = text.indexOf('\n\n', m.index);
    const blockEnd = nextBreak < 0 ? text.length : nextBreak;
    const from = Math.max(blockStart, m.index - WINDOW_BEFORE);
    const to = Math.min(blockEnd, m.index + m[0].length + WINDOW_AFTER);
    const passage = text.slice(from, to);
    const override = overrideRe.test(passage);
    for (const [kind, action] of actions) {
      if (!action.test(passage)) continue;
      if (kind === 'command' && !override && !runTool.test(passage)) continue;
      return { kind, start: from, end: to };
    }
    if (m[0].length === 0) re.lastIndex++;
  }
  return null;
}

/** Cheap first look on the whole text (visible and hidden), before the content script measures which parts are hidden. */
export function mayHaveHiddenPrompt(lowerText: string): boolean {
  return patterns().address.test(lowerText.length > MAX_TEXT * 4 ? lowerText.slice(0, MAX_TEXT * 4) : lowerText);
}
