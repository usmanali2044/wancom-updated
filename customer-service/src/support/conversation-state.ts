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

export function networkState(turns: Turn[]): NetworkState {
  const state: NetworkState = { deviceScope: 'unknown', light: 'unknown', reconnectTried: false, vpnTried: false, restarted: false, unresolved: false, failures: 0 };
  let lastAdvice = '';
  for (const turn of turns) {
    if (turn.role === 'assistant') { if (!turn.staff) lastAdvice = turn.content; continue; }
    const text = turn.content.replace(/’/g, "'");
    // Test negated working statements BEFORE positive working statements.
    const othersFail = /(?:other|baqi|baaki).{0,25}(?:devices?|phones?|laptops?)?.{0,8}(?:don'?t|doesn'?t|do not|does not|not|aren'?t|nahi|nahin|nhi|fail|down)|(?:baqi|baaki).{0,35}(?:nahi|nahin|nhi)/i.test(text);
    const onlyOne = /(?:only|just|sirf).{0,20}(?:on )?(?:one|my|mere|mera|meri|phone|device|mobile|laptop)|(?:on )?my (?:device|phone|mobile|laptop).{0,15}(?:only|alone)|issue is on my device/i.test(text);
    const allFail = /(?:all|every|sab|saray|saare).{0,30}(?:devices?|phones?|laptops?)?.{0,20}(?:not|don'?t|doesn'?t|nahi|nahin|nhi|fail|down|disconnect|slow)|(?:not working|doesn'?t work|down|fail(?:s|ed)?|nahi chal|slow|speed).{0,30}(?:on |for )?(?:all|every|sab|saray|saare).{0,15}(?:devices?|phones?|laptops?)/i.test(text);
    const othersWork = /(?:other|baqi|baaki).{0,30}(?:work|fine|theek|sahi)/i.test(text) && !othersFail;
    if (othersFail) state.deviceScope = 'multiple';
    else if (onlyOne) state.deviceScope = 'single';
    else if (allFail) state.deviceScope = 'multiple';
    else if (othersWork) state.deviceScope = 'single';
    const redLos = /(?:red|laal).{0,15}los|los.{0,15}(?:red|laal)/i.test(text);
    const redLight = /(?:red|laal).{0,25}(?:light|router)|(?:light|router).{0,25}(?:red|laal)/i.test(text);
    const redNegated = /\b(?:no|not|nahi|nahin)\b.{0,12}(?:red|laal)|(?:red|laal).{0,12}\b(?:nahi|nahin)\b/i.test(text);
    if (/^los[.!\s]*$/i.test(text) && state.light === 'red') state.light = 'red_los';
    else if (redLos && !redNegated) state.light = 'red_los';
    else if (redLight && !redNegated) state.light = 'red';
    else if (/lights?.{0,25}(?:normal|green|theek)|normal.{0,20}lights?|(?:no|off).{0,12}(?:router )?los|los.{0,10}off/i.test(text) && !/not normal|normal nahi/i.test(text)) state.light = 'normal';
    const failed = failureMessage.test(text);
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
