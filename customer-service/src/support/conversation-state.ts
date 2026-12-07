import { normalizeDeviceAnswer, stillUnresolved } from './support-question-bank';
import type { Turn } from './triage';

export type NetworkState = {
  deviceScope: 'unknown' | 'single' | 'multiple';
  light: 'unknown' | 'normal' | 'red' | 'red_los';
  reconnectTried: boolean;
  vpnTried: boolean;
  restarted: boolean;
  unresolved: boolean;
  failures: number;
};
export const failureMessage = /\b(?:not working|not work|doesn['’]?t work|don['’]?t work|still|same (?:issue|problem)|no (?:change|luck)|failed|nahi|nahin|nhi)\b|(?:nahi|nahin|nhi).{0,12}(?:chal|kar|ho)|kaam.{0,12}(?:nahi|nahin|nhi)/i;
export const followupMessage = /\b(?:device|phone|mobile|laptop|lights?|restart|reboot|reconnect|vpn|browser|error|still|same issue|abhi|phir bhi|sirf|baqi|baaki|sab|saray|saare|respond|reply)\b|kya masla|what.*(?:next|wrong)|not work|nahi.{0,12}(?:chal|kar)|kaam.{0,12}(?:nahi|nahin|nhi)|^(?:yes(?: please)?|no|ok|okay|thanks|thank you|haan|han|nahi|nahin|ji|theek)[!.\s]*$/i;
const reconnectStep = /reconnect|wi-?fi.{0,15}off.{0,15}on|disconnect.{0,80}connect/i;
const vpnStep = /vpn|proxy/i;
const restartStep = /(?:restart|reboot).{0,25}(?:router|modem)|(?:router|modem).{0,40}(?:restart|reboot|off)|turn the router off|router ko .{0,30}band/i;

// Short answers to the device-scope question, including common mobile typos.
export function deviceScopeAnswer(text: string): 'single' | 'multiple' | undefined {
  const answer = normalizeDeviceAnswer(text);
  if (/^(?:(?:yes|yeah|haan|ji)[, ]+)?(?:(?:it(?: is|['’]s) )?happening |(?:the )?(?:issue|problem) (?:is )?)?(?:on )?(?:all|every|multiple|both|sab|saray|saare) (?:devices?|phones?|laptops?)(?: (?:par|pe))?(?: masla hai| issue hai)?$/i.test(answer)) return 'multiple';
  if (/^(?:(?:yes|yeah|haan|ji)[, ]+)?(?:(?:it(?: is|['’]s) )?happening |(?:the )?(?:issue|problem) (?:is )?)?(?:only|just|sirf) (?:on )?(?:(?:one|once|ek|aik)(?: (?:device|phone|mobile|laptop)(?: (?:par|pe))?)?|(?:my|my own|mere|mera|meri) (?:device|phone|mobile|laptop)(?: (?:par|pe))?)(?: (?:hai|masla hai|issue hai))?$/i.test(answer)) return 'single';
}

export function networkState(turns: Turn[]): NetworkState {
  const state: NetworkState = { deviceScope: 'unknown', light: 'unknown', reconnectTried: false, vpnTried: false, restarted: false, unresolved: false, failures: 0 };
  let lastAdvice = '';
  for (const turn of turns) {
    if (turn.role === 'assistant') {
      if (!turn.staff && !['outside_support_scope', 'verified_billing_guidance', 'existing_ticket_status'].includes(turn.reason || '')) {
        lastAdvice = turn.content;
      }
      continue;
    }
    const text = turn.content.replace(/’/g, "'");
    // Test negated working statements BEFORE positive working statements.
    const othersFail = /(?:other|baqi|baaki).{0,25}(?:devices?|phones?|laptops?)?.{0,8}(?:don'?t|doesn'?t|do not|does not|not|aren'?t|nahi|nahin|nhi|fail|down)|(?:baqi|baaki).{0,35}(?:nahi|nahin|nhi)/i.test(text);
    const onlyOne = /(?:only|just|sirf).{0,20}(?:on )?(?:one|my|mere|mera|meri|phone|device|mobile|laptop)|(?:on )?my (?:device|phone|mobile|laptop).{0,15}(?:only|alone)|issue is on my device/i.test(text);
    const allFail = /(?:all|every|sab|saray|saare).{0,30}(?:devices?|phones?|laptops?)?.{0,20}(?:not|don'?t|doesn'?t|nahi|nahin|nhi|fail|down|band|disconnect|slow)|(?:not working|doesn'?t work|down|fail(?:s|ed)?|nahi chal|slow|speed).{0,30}(?:on |for )?(?:all|every|sab|saray|saare).{0,15}(?:devices?|phones?|laptops?)/i.test(text);
    const othersWork = /(?:other|baqi|baaki).{0,30}(?:work|fine|theek|sahi)/i.test(text) && !othersFail;
    if (othersFail) state.deviceScope = 'multiple';
    else if (onlyOne) state.deviceScope = 'single';
    else if (allFail) state.deviceScope = 'multiple';
    else if (othersWork) state.deviceScope = 'single';
    else {
      const answer = deviceScopeAnswer(text);
      if (answer) state.deviceScope = answer;
    }
    const redLos = /(?:red|laal).{0,15}los|los.{0,30}(?:red|laal)/i.test(text);
    const redLight = /(?:red|laal).{0,25}(?:light|router)|(?:light|router).{0,25}(?:red|laal)/i.test(text);
    const redNegated = /\b(?:no|not|nahi|nahin)\b.{0,12}(?:red|laal)|(?:red|laal).{0,12}\b(?:nahi|nahin)\b/i.test(text);
    if (/^los[.!\s]*$/i.test(text) && state.light === 'red') state.light = 'red_los';
    else if (redLos && !redNegated) state.light = 'red_los';
    else if (redLight && !redNegated) state.light = 'red';
    else if (/lights?.{0,25}(?:normal|green|theek)|normal.{0,20}lights?|(?:no|off).{0,12}(?:router )?los|los.{0,10}off/i.test(text) && !/not normal|normal nahi/i.test(text)) state.light = 'normal';
    if (/lights?|los|pon|rang/i.test(lastAdvice) && /^(?:green|normal|hara)(?: hai)?[.!\s]*$/i.test(text)) state.light = 'normal';
    if (/lights?|los|pon|rang/i.test(lastAdvice) && /^(?:red|laal)(?: hai)?[.!\s]*$/i.test(text)) state.light = /\blos\b/i.test(lastAdvice) && !/\bpon\b/i.test(lastAdvice) ? 'red_los' : 'red';
    const failed = stillUnresolved.test(text) || failureMessage.test(text);
    if (failed) {
      state.unresolved = true; state.failures++;
      // A negative answer to our last suggested step means that step failed;
      // it does not mean the user changed their earlier device/light facts.
      if (reconnectStep.test(lastAdvice)) state.reconnectTried = true;
      if (vpnStep.test(lastAdvice)) state.vpnTried = true;
      if (restartStep.test(lastAdvice)) state.restarted = true;
    }
    if (reconnectStep.test(text) && !/have not|haven't|did not|didn't|not tried/i.test(text)) state.reconnectTried = true;
    if (vpnStep.test(text) && /(?:off|disabled|turned|tried|band)/i.test(text)) state.vpnTried = true;
    if (/(?:restart|reboot).{0,25}(?:router|modem)|turn(?:ed)? (?:the |a )?(?:router|modem) off|router ko .{0,20}band|turn(?:ed)? off everything/i.test(text) && !/have not|haven't|did not|didn't|not tried/i.test(text)) state.restarted = true;
    lastAdvice = '';
  }
  return state;
}

/** Dispatch only on reported physical damage or a persistent outage across devices after a router restart. */
export function confirmedFieldFault(turns: Turn[]): 'line' | 'outage' | undefined {
  const users = turns.filter((turn, index) => turn.role === 'user' && turns[index + 1]?.reason !== 'outside_support_scope');
  const latest = users.at(-1)?.content.trim() ?? '';
  const preference = users.findLast(turn => /\b(?:visit|technician)\b/i.test(turn.content) &&
    /(?:do not|don't|dont|no |cancel|mat |nahi|nahin|chahiye|bhej|want|send|book)/i.test(turn.content));
  if (preference && /(?:do not|don't|dont|cancel|no |mat |nahi|nahin).{0,30}(?:send|visit|technician|bhej)|(?:visit|technician).{0,20}(?:mat|nahi|nahin|cancel)/i.test(preference.content)) return;
  const uncertain = /\b(?:if|suppose|would|could|might|maybe|possibly|pretend|imagine|agar|shayad|lagta hai|not sure)\b|\?/i;
  const recovered = /\b(?:fixed|repaired|working now|works now|now working|back online|theek ho gay[ai]|chal gaya)\b/i;
  if (uncertain.test(latest) || recovered.test(latest)) return;
  const line = /\b(?:fiber|fibre|optic(?:al)? cable|internet cable)\b/i;
  const damaged = /\b(?:cut|broken|snapped|severed|broke|kata|kati|kat ga(?:y)?[ai]|toot|tooti|toota)\b/i;
  const negation = /\b(?:not|isn't|isnt|wasn't|wasnt|never|no|nahi|nahin|nhi)\b/i;
  const clauses = latest.split(/[.!;,]|\b(?:but|lekin)\b/i);
  if (clauses.some(clause => line.test(clause) && damaged.test(clause) && !negation.test(clause)
    && !/\b(?:how|why|what|kya|kaise|kese|last week|used to|pehle)\b/i.test(clause))) return 'line';
  // Require the customer's own report of a completed router restart for automatic dispatch.
  // Suggested steps and a bare "no" can guide chat, but cannot establish completion.
  const resetAt = users.findLastIndex(turn => recovered.test(turn.content));
  const episode = users.slice(resetAt + 1);
  const siteScope = episode.findLast(turn =>
    /\b(?:only|just|sirf)\b.{0,25}\b(?:website|site|app|youtube|netflix)\b|\b(?:other sites|other websites|baqi websites)\b.{0,15}(?:work|theek)|\b(?:all|every|sab) (?:websites?|sites?|apps?)\b/i.test(turn.content));
  if (siteScope && !/\b(?:all|every|sab) (?:websites?|sites?|apps?)\b/i.test(siteScope.content)) return;
  const state = networkState(episode);
  const persistentLos = /(?:still|remains?|lagatar|ab bhi|abhi bhi).{0,30}(?:red|laal|blink)|(?:red|laal|blink\w*).{0,35}(?:since|for (?:an? |\d+ )?(?:hours?|minutes?)|subah se|lagatar)/i;
  if (state.deviceScope === 'multiple' && state.light === 'red_los' &&
      /\blos\b/i.test(latest) && persistentLos.test(latest)) return 'outage';
  const lastRestart = episode.findLast(turn => /\b(?:restart\w*|reboot\w*|power[ -]?cycl\w*)\b/i.test(turn.content) &&
    /\b(?:router|modem|onu|ont)\b/i.test(turn.content));
  if (!lastRestart || uncertain.test(lastRestart.content)) return;
  const restart = lastRestart.content;
  if (/\b(?:didn't|did not|haven't|have not|never|not yet|should|will|going to)\b.{0,35}\b(?:restart|reboot)|(?:restart|reboot).{0,18}(?:nahi|nahin|nhi) (?:kiya|kia|kara)/i.test(restart)) return;
  if (!/\b(?:restarted|rebooted|power[ -]?cycled)\b|(?:restart|reboot) (?:kar (?:liya|lia|diya|dia)|kiya|kia)/i.test(restart)) return;
  const failed = /still.{0,30}(?:down|offline|fail|not work|no internet)|(?:no internet|not working|no change|same (?:problem|issue))|(?:ab bhi|abhi bhi|phir bhi).{0,30}(?:nahi|nahin|nhi)|(?:nahi|nahin|nhi) chal/i.test(latest);
  if (state.deviceScope === 'multiple' && failed) return 'outage';
}
