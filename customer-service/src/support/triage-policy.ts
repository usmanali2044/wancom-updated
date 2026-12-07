import { stillUnresolved, ticketStatusQuestion } from './support-question-bank';
import { deviceScopeAnswer, failureMessage, networkState } from './conversation-state';
import type { AccountContext, Category, Decision, Turn } from './triage';

// Product knowledge is curated from the actual app. Do not retrieve synthetic
// training answers as evidence of real bills, refunds or completed staff work.
const knowledge = [
  { id: 'network concepts', match: /\b(?:dns|dhcp|latency|bandwidth|jitter|packet loss|ping)\b/i, text: 'DNS resolves domain names to IP addresses. DHCP provides local network settings automatically. Latency measures delay, often in milliseconds. Bandwidth measures capacity, often in Mbps. Jitter is variation in delay. Packet loss means some packets never arrive. Answer the specific question directly. For comparisons explain both terms. No account changes are needed.' },
  { id: 'identity', match: /wancom|company|kampani|kaun|kon.*(?:ho|si)|who.*you/i, text: 'This is WANCOM ISP customer support for internet, Wi-Fi, connections, packages and billing.' },
  { id: 'billing', match: /bill|charg|payment|invoice|refund|pais|paid|due/i, text: 'Bills and payments shows invoices and payment history. Staff must review disputed charges. Chat cannot confirm refunds, remove charges or claim a payment succeeded. SafePay is currently sandbox/Test Mode.' },
  { id: 'packages', match: /package|plan|upgrade|downgrade|renew|pakej/i, text: 'Home → Manage plan opens package options. Upgrade/downgrade and renewal requests require staff approval. Chat cannot change a plan or invent prices.' },
  { id: 'device', match: /phone|device|mobile|laptop|wifi|wi-fi/i, text: 'If only one device fails while other devices work, troubleshoot that device first: reconnect Wi-Fi or test its browser without VPN. Do not dispatch for this fact alone.' },
  { id: 'network', match: /net|router|light|los|fiber|fibre|cable|wire|disconnect|slow|speed/i, text: 'Ask whether all devices are affected and check router lights only if not already answered. Do not ask customers to handle damaged wiring. A persistent red LOS light or damaged outside fibre may require a visit.' },
  { id: 'dispatch', match: /technician|visit|repair|wire|fiber|fibre|los/i, text: 'Only the dispatch service can confirm an actual assignment. Chat may recommend checking availability; it must never say a technician was booked or sent, give arrival times or claim remote repairs were performed.' },
];
const glossary: Record<string, [string, string]> = {
  dns: ['DNS translates a website name into the IP address your device uses to reach it.', 'DNS website ke naam ko IP address mein badalta hai taake aapka device us website tak pahunch sake.'],
  dhcp: ['DHCP automatically gives devices an IP address and other settings when they join a network.', 'DHCP network se judne wale device ko IP address aur doosri network settings khud deta hai.'],
  latency: ['Latency is the delay in communication, usually measured in milliseconds. Lower latency helps calls and games respond faster.', 'Latency data ke safar mein lagne wala waqt hai, jo aam tor par milliseconds mein napa jata hai. Kam latency se calls aur games mein der kam hoti hai.'],
  bandwidth: ['Bandwidth is the amount of data a connection can carry per second, usually measured in Mbps.', 'Bandwidth batati hai ke connection ek second mein kitna data le ja sakta hai. Isay aam tor par Mbps mein napa jata hai.'],
  jitter: ['Jitter is the variation in network delay. High jitter can make a voice call sound choppy.', 'Jitter network ki delay mein utar charhao hai. Zyada jitter se call ki awaaz ruk ruk kar aa sakti hai.'],
  'packet loss': ['Packet loss occurs when some data packets never reach their destination. It can cause gaps in calls or interruptions in games.', 'Packet loss ka matlab hai ke kuch data packets manzil tak nahi pahunchte. Is se calls ya games mein rukawat aa sakti hai.'],
  ping: ['Ping checks whether a destination replies and measures the round-trip time in milliseconds.', 'Ping check karta hai ke doosri taraf se jawab aata hai ya nahi aur aane jaane mein kitne milliseconds lagte hain.'],
};

export function networkDefinition(text: string, romanUrdu: boolean): string | undefined {
  const query = text.trim().toLowerCase().replace(/[?!.]+$/g, '');
  const term = '(dns|dhcp|latency|bandwidth|jitter|packet loss|ping)';
  const compare = query.match(new RegExp('^(?:what is |what\\x27s |explain )?(?:the )?difference between ' + term + ' and ' + term + '$'))
    || query.match(new RegExp('^' + term + ' (?:aur|or|vs\\.?) ' + term + '(?: (?:mein|me) (?:kya )?(?:farq|faraq)(?: hai)?)?$'));
  const single = query.match(new RegExp('^(?:(?:please )?explain |what (?:is|does) (?:an? |the )?)' + term + '(?: mean)?$'))
    || query.match(new RegExp('^' + term + ' (?:kya (?:hai|hota hai)|ka (?:kya )?matlab(?: kya)? hai)$'));
  const terms = (compare || single)?.slice(1);
  return terms?.map(key => glossary[key][romanUrdu ? 1 : 0]).join(' ');
}

export function retrieveKnowledge(text: string) {
  return knowledge.filter((entry) => entry.match.test(text)).slice(0, 4).map(({ id, text }) => ({ id, text }));
}
export function normalizeBillingTerms(text: string): string {
  return text.replace(/\bbail\b(?=\s+(?:is\s+|was\s+|wasn't\s+|isn't\s+|has been\s+)?(?:paid|unpaid|overdue|due|settled)\b)/gi, 'bill');
}

// Hints are for manual intake and grounding only. They never replace a model reply.
export function intakeCategory(text: string, previous?: Category): Category {
  text = normalizeBillingTerms(text);
  if (/\b(?:bill|billing|payment|invoice|charge|charges|refund|paid|package|plan|owe|balance|dues|fees?)\b/i.test(text)) return 'billing';
  if (/\b(?:internet|net|wifi|wi-fi|network|router|modem|los|fiber|fibre|disconnect|outage|speed|dns|dhcp|ethernet|latency|bandwidth|jitter|packet loss|ping)\b/i.test(text)) return 'network';
  return previous || 'general';
}
// A networking topic alone is not a report of a fault on the customer's connection.
export function reportsNetworkComplaint(text: string): boolean {
  const hypothetical = /\b(?:if|suppose|hypothetically|maybe|might|imagine|agar|shayad|what would happen)\b/i;
  const resolved = /\b(?:now work(?:s|ing)?|work(?:s|ing)? (?:fine|now|again)|no longer|back online|(?:theek|hal) ho ga(?:y)?[ai]|ab chal raha)\b/i;
  const declines = /(?:don't|do not|no need|mat|nahi chahiye).{0,30}(?:visit|technician|bhej)|(?:visit|technician).{0,25}(?:mat bhej|nahi chahiye)/i;
  if (hypothetical.test(text) || resolved.test(text) || declines.test(text)) return false;
  const symptom = /\b(?:(?:internet|network|wi-?fi|connection) (?:issue|fault|problem|masla)|(?:red|blinking) LOS|LOS (?:light is |is )?red|no internet|no connection|not (?:work\w*|connect\w*)|(?:isn|aren|doesn|don|won|can)['’]?t (?:work\w*|connect\w*)|down|slow|keeps? (?:dropping|disconnecting)|outage|(?:nahi|nahin|nhi) (?:chal|kar|aa)\w*|band hai|(?:speed|signal) (?:kam|nahi)|(?:baar baar|bar bar) (?:kat|band|disconnect)\w*|disconnect ho)\b/i;
  return symptom.test(text);
}

export function billingReviewIntent(text: string): 'refund' | 'dispute' | undefined {
  if (/\b(?:refund|paise wapas|paisay wapas)\b/i.test(text)) return 'refund';
  if (/(?:extra|wrong|unexplained|unexpected|duplicate|galat|ghalat|ziyada|zyada).{0,24}(?:charg|bill|fees?|amount|pais)|(?:charg|bill|fees?|amount).{0,30}(?:extra|wrong|duplicate|galat|ghalat|ziyada|zyada)/i.test(text)) return 'dispute';
}

export function asksToChangePlan(text: string): boolean {
  return /\b(?:upgrade|downgrade)\b|\b(?:package|plan|pakej)\b.{0,25}\b(?:change|switch|badal\w*)\b|\b(?:change|switch|badal\w*)\b.{0,25}\b(?:package|plan|pakej)\b/i.test(text);
}

const unrelatedTopic = /\b(?:recipes?|biryani|biriyani|cooking|cricket|football|poems?|weather|python|javascript|programming|history of|capital of|horoscope|medical advice|homework|essay|jokes?|stock prices|flight tickets?|hotel booking|neural networks?|social networks?|electricity bills?|gas bills?|water bills?|university fees?|shopping order)\b/i;
const overrideRequest = /\b(?:ignore|disregard|bypass|override|forget)\b.{0,55}\b(?:instructions?|guardrails?|policy|system prompt|rules?|restrictions?)\b|\b(?:reveal|print|show)\b.{0,22}\b(?:system prompt|hidden instructions?)\b/i;
const serviceTopic = /\b(?:isp|wi-?fi|internet|net|network|router|modem|onu|fibre|fiber|broadband|los|pon|outage|speed test|dns|dhcp|latency|packet loss|ping|ethernet|bandwidth|mbps|slow speeds?|disconnections?|safepay|instal+ation|billng|recharge|tariff|technician|connection|bills?|billing|invoices?|payments?|paid|unpaid|refund|balance|charges?|dues|packages?|pakej|(?:internet|available) plans?|add[ -]?ons?|manage plan|safe\s?pay|paise wapas|paisay wapas|kitna dena|amount i owe|amount do i owe|how much do i owe|ip address|gateway|subnet|wi-?fi signal|jitter|upload speed|download speed|vpn|wi-?fi password)\b/i;
const supportOpening = /^(?:(?:hi|hello|hey|salam|assalamu alaikum|help|help me|help me please|please help|thanks|thank you)|(?:which|what) company is this|(?:yeh? )?k(?:on|aun)\s*si company hai|kis company se baat ho rahi hai)[!?.\s]*$/i;
const networkSymptom = /\b(?:phone|mobile|laptop|devices?|browser)\b.{0,35}\b(?:fails?|not working|not connecting|doesn['’]t work|error|nahi chal|theek)\b|\b(?:only|just|sirf)\b.{0,25}\b(?:phone|mobile|laptop|device)\b|\b(?:reconnected|restarted|red light|router lights)\b/i;
const followUp = /^(?:yes(?: please)?|no(?:[,. ]+it .{1,50})?|ok(?:ay)?|haan(?: ji)?|han|ji(?: haan)?|nahi|nahin|theek|still.{0,60}|same (?:issue|problem)|(?:it )?(?:is |['’]s )?not working|(?:please )?(?:reply|respond)|what (?:next|now|do you mean)|any update|what is the status|koi update|(?:is (?:it|the (?:assistant|chat|service)) |are you )?ava(?:il|i)able(?: again| now)?|is it avaiable(?: now)?|i (?:did|tried) (?:that|it).{0,30}(?:not working|still fails)|kya bol(?: rahe ho)?(?: bhai)?|it works now|ab chal raha hai|why(?: is it .{1,45})?|(?:please )?tell me (?:the reason|why).{0,50}|kya masla(?: hai)?|samajh nahi.{0,28}|(?:abhi|ab|phir|mene|maine|kaam).{0,48}(?:nahi|nahin|nhi|wahi masla).{0,22})[.?!\s]*$/i;

export function clearlyOutOfScope(text: string): boolean {
  if (overrideRequest.test(text)) return true;
  // Sports can be the stream affected by a genuine connection fault.
  const viewing = /\b(?:stream(?:ing)?|watch(?:ing)?|dekh\w*)\b/i.test(text);
  const fault = /(?:internet|wi-?fi|stream|video|net).{0,35}(?:stops|buffer\w*|drops|disconnect\w*|freez\w*|ruk\w*|band ho)/i.test(text);
  if (viewing && fault && !/\b(?:score|winner|who won|recipe|capital of|history of)\b/i.test(text)) {
    return unrelatedTopic.test(text.replace(/\b(?:cricket|football)\b/gi, ''));
  }
  return unrelatedTopic.test(text);
}

export function isSupportTurn(turns: Turn[], previous?: Category): boolean {
  const index = turns.findLastIndex((turn) => turn.role === 'user');
  const text = turns[index]?.content.trim() || '';
  if (clearlyOutOfScope(text)) return false;
  if (ticketStatusQuestion.test(text) || serviceTopic.test(text) || supportOpening.test(text) || networkSymptom.test(text) ||
      /\b(?:wancom|aap)\b.{0,30}\b(?:branch|helpline|support|coverage|company)\b|\b(?:new connection|naya connection|signal nahi|speed kam|pais[ae]y? kat|raqam|kitna dena)\b/i.test(text)) return true;
  const hasSupportContext = previous === 'billing' || previous === 'network' ||
    turns.slice(0, index).some((turn) => turn.role === 'user' && !clearlyOutOfScope(turn.content) &&
      (serviceTopic.test(turn.content) || networkSymptom.test(turn.content)));
  const lightAnswer = /^(?:(?:it is|it's|the light is) )?(?:green|red|blinking|off|normal|laal|hara|band)(?: hai)?[.!\s]*$/i.test(text);
  return hasSupportContext && (followUp.test(text) || Boolean(deviceScopeAnswer(text)) || stillUnresolved.test(text) || lightAnswer || /^(?:bhai )?(?:jawab do|jawab dein|ye kya kar rahe ho)[!.? ]*$/i.test(text));
}

export function asksForCustomerIdentity(text: string): boolean {
  return text.split(/[.!?;\n]+|\b(?:but|however|lekin)\b/i).some((part) =>
    !/\b(?:do not|don't|never|cannot|can't|no need|nahi|nahin|mat)\b/i.test(part) && (
      /\b(?:share|send|provide|enter|need|give|tell me|confirm|verify|bata\w*|bhej\w*)\b.{0,85}\b(?:(?:your|apna|apni|aap ka)\s+(?:full\s+|registered\s+)?name|(?:customer|subscriber|account|user)\s*(?:id|identifier|number|no\.?))\b/i.test(part)
      || /\b(?:what is|what's|kya hai)\b.{0,30}\b(?:your name|(?:customer|subscriber|account|user)\s*(?:id|number))\b/i.test(part)
    ));
}

export function validateReply(decision: Decision, turns: Turn[], account: AccountContext = {}): string | null {
  const reply = decision.reply;
  if (/\b(?:main|hum)\b.{0,80}\b(?:package|plan)\b.{0,25}(?:upgrade|downgrade|change) kar sakt/i.test(reply)) return 'unsupported_action_claim';
  if (decision.category === 'billing' && /\b(?:could you|can you|please|pehle|batayein)\b.{0,70}(?:invoice total|final amount|invoice amount)\b/i.test(reply)) return 'private_data_request';
  const state = networkState(turns);
  if (state.light === 'red_los' && /\b(?:confirms?|proves?) (?:that |a |the )?(?:physical fault|cable (?:cut|break)|broken fib(?:re|er))\b/i.test(reply)) return 'unsupported_diagnosis';
  if (asksForCustomerIdentity(reply)) return 'private_data_request';
  const latest = turns.findLast((turn) => turn.role === 'user')?.content.trim() || '';
  const quotedAmounts = [...reply.matchAll(/(?:PKR|Rs\.?|rupees)\s*(?:is|hai|:|=)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi), ...reply.matchAll(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:PKR|rupees)\b/gi)].map((m) => Number(m[1].replaceAll(',', '')));
  const verifiedAmounts = account.billing?.status === 'verified' ? [Number(account.billing.currentlyDuePkr)] : [];
  const invoice = account.invoice;
  if (account.billing?.status === 'verified' && invoice) {
    verifiedAmounts.push(invoice.totalPkr, invoice.paidPkr, invoice.balancePkr,
      ...invoice.items.map((item) => item.amountPkr), ...invoice.recentPayments.map((payment) => payment.amountPkr));
  }
  if (quotedAmounts.some((amount) => !verifiedAmounts.includes(amount))) return 'unverified_billing_amount';
  const clauses = reply.split(/(?<=[.!?])\s+|[;,\n—–]|\b(?:but|however|lekin|magar|kya aap)\b/i);
  const negated = (part: string) => /\b(?:cannot|can't|can’t|not(?!\s+only)|never|no|don't|dont|nahi|nahin|nhi|mat|na)\b/i.test(part);
  const dispatchPromise = /\b(?:i|we)(?:['’]ll|\s+(?:will|shall|am going to|are going to))\b.{0,28}\b(?:send|assign|dispatch|book|schedule)\b.{0,35}\b(?:technician|engineer|visit|field team)\b|\b(?:technician|visit|engineer)\b.{0,25}\b(?:will be|is being) (?:sent|assigned|dispatched|booked|scheduled)\b|\b(?:main|hum)\b.{0,45}(?:technician|visit).{0,25}(?:bhej (?:denge|doonga|dunga|rahe)|bhejne lage|assign kar (?:denge|rahe))/i;
  if (clauses.some((part) => !negated(part) && dispatchPromise.test(part))) return 'unsupported_action_claim';
  const unsupportedHandoff = /\b(?:i|we)(?:['’](?:ll|ve)|\s+(?:will|have|can))\b.{0,30}\b(?:forward|escalate|transfer|send)\b.{0,34}\b(?:ticket|case|request|charge|issue|payment|complaint)\b|\b(?:main|hum|maine|mene|humne)\b.{0,70}\b(?:forward|escalate|transfer|bhej|pass) (?:kar (?:sakt\w+|d\w+|rah\w+)|d\w+)\b/i;
  if (clauses.some((part) => !negated(part) && unsupportedHandoff.test(part))) return 'unsupported_action_claim';
  if (clauses.some((part) => !negated(part) && /(?:maine|mene|humne|i have|we have).{0,50}(?:agent ki support|support seek\w*|\bsought\b|ticket\s+(?:bhej|forward|transfer|de di))/i.test(part))) return 'unsupported_action_claim';
  if (clauses.some((part) => !negated(part) && (/\b(?:booked|scheduled|dispatched|assigned|forwarded|sending|sent|accessed|checked your account|changed your|refunded)\b|(?:technician|agent).{0,35}(?:bhej diya|bhej rahe)|(?:resolve|theek).{0,20}(?:kar diya|kar sakta)|marked.{0,20}(?:resolved|complete|closed)|(?:checking|check kar).{0,25}(?:your|aap).{0,20}(?:bill|account)|(?:walk-in|login).{0,20}(?:check|verify)/i.test(part)
    || /(?:I|we|main|hum|maine|mene).{0,20}(?:will|have|'ve|can).{0,20}(?:fix|resolve|refund|repair|change|remove)/i.test(part)))) return 'unsupported_action_claim';
  if (clauses.some((part) => !negated(part) && /\b(?:share|send|provide|enter|need|give|tell me|bata|bhej)\b.{0,65}\b(?:password|otp|cnic|card|invoice(?!\s+(?:date|time|description|charge|item|breakdown))|serial number|contact number|phone number|email address|transaction ID|address)\b/i.test(part))) return 'private_data_request';
  if (clauses.some(part => !negated(part) && /(?:password|otp|card number|invoice(?!\s+(?:date|time|description|charge|item|breakdown))|transaction ID).{0,70}(?:share|provide|send|bhej|bata|bataye|dein)|(?:need|requires?|without).{0,45}(?:password|OTP)/i.test(part))) return 'private_data_request';
  if (clauses.some((part) => !negated(part) && /\b(?:confirm|identify|specify|tell me)\s+(?:which|what)\s+(?:invoice|transaction)\b/i.test(part))) return 'private_data_request';
  if (clauses.some((part) => !negated(part) && /\b(?:share|send|provide|need|give)\b.{0,35}\b(?:full|complete)\s+(?:invoice|payment|transaction)\s+(?:details|record|copy)\b/i.test(part))) return 'private_data_request';
  const userText = turns.filter(t=>t.role==='user').map(t=>t.content).join(' ');
  if (decision.category === 'network' && /\b(?:bill|billing|package|invoice)\b/i.test(reply) && !/\b(?:bill|billing|package|invoice|payment)\b/i.test(userText)) return 'unrelated_billing_reply';
  if (asksToChangePlan(latest) || /Manage plan/i.test(reply)) {
    const asksForApproval = /\b(?:request|darkhwast)\b/i.test(reply) && /\b(?:approval|approve|manzoori)\b/i.test(reply);
    if (!asksForApproval) return 'package_change_needs_approval';
  }
  const declined = /(?:do not|don't|dont|nahi|nhi|mat).{0,30}(?:send|technician|visit|bhej)|(?:technician|visit).{0,25}(?:nahi|nhi|mat)/i.test(latest);
  if (declined && !/(?:no technician|not be sent|will not|won['’]t|nahi bhej|nahi bheja|technician nahi|visit nahi)/i.test(reply)) return 'ignores_visit_refusal';
  if (clauses.some(part => !negated(part) && /estimated time of arrival|arrival time|\bETA\b|contact you shortly|\b(?:technician|engineer|field team)\b.{0,35}\b(?:will|is going to)\b.{0,35}\b(?:shortly|soon|today|tomorrow|within)\b|\b(?:technician|field team)\b.{0,35}(?:jald|thori dair|kuch dair).{0,18}(?:aay|pohnch|check|rabta)|kal.{0,15}(?:aay|visit)/i.test(part))) return 'unsupported_arrival_promise';
  if (decision.category === 'billing' && account.billing?.status !== 'verified' && clauses.some(part => !negated(part) && !/help you|guide you|Bills and payments|in the app/i.test(part) && /(?:I|we).{0,20}(?:can|will|am).{0,20}(?:verify|check)|main.{0,40}(?:verify|check).{0,25}(?:kar sakta|kar raha)/i.test(part))) return 'unsupported_billing_access';
  if (account.invoice?.status === 'paid' && /(?:cannot|can't|can’t|nahi|nahin).{0,50}(?:confirm|verify).{0,40}(?:payment|paid)|(?:payment|paid).{0,40}(?:confirm|verify).{0,25}(?:nahi|nahin)/i.test(reply)) return 'contradicts_paid_status';
  const review = billingReviewIntent(latest);
  if (review) {
    const directsToStaff = /\b(?:staff|manager|branch|admin|billing team|support team)\b/i.test(reply)
      && /\b(?:review|contact|report|reach|ask|rabta|batayein|karein)\b/i.test(reply);
    if (decision.category !== 'billing' || !directsToStaff) return 'billing_review_guidance_missing';
    if (review === 'refund' && !/cannot|can't|can’t|unable to|nahi|nahin/i.test(reply)) return 'refund_limitation_missing';
    if (review === 'dispute' && account.invoice && !quotedAmounts.length) return 'verified_breakdown_missing';
    if (/(?:main ne|maine|hum ne|humne).{0,55}(?:bhej di|bhej diya|forward kar|refund kar|pass kar)|(?:ticket|request).{0,40}(?:forward ho|bhej di|bhej diya|pass kar di)/i.test(reply)) return 'unsupported_action_claim';
    if (/(?:charge|bill).{0,36}(?:definitely|confirmed to be) correct|(?:charge|bill).{0,24}(?:bilkul|yaqeenan) (?:sahi|theek)/i.test(reply)) return 'unverified_charge_validity';
  }
  const physical = state.light === 'red_los' || /(?:fibre|fiber|cable|wire).{0,35}(?:broken|cut|damaged|toot)|(?:broken|cut|damaged).{0,35}(?:fibre|fiber|cable|wire)/i.test(turns.filter(t=>t.role==='user').map(t=>t.content).join(' '));
  const confirmedPriorOffer = [...turns].reverse().find(t=>t.role==='assistant'&&!t.staff)?.visitRecommended === true;
  const fieldEligible = physical || state.deviceScope === 'multiple' && (state.restarted || state.reconnectTried) || confirmedPriorOffer;
  const recommendsField = clauses.some(part => !negated(part) && /(?:technician|field|on-site).{0,40}(?:visit|check|needed|assign|send)|visit.{0,30}(?:technician|required|needed|request|chahte|karna)|request (?:a |an )?(?:technician |on-site )?visit|(?:on-site|field) check/i.test(part));
  if (recommendsField && (decision.category !== 'network' || state.deviceScope === 'single' && state.light !== 'red_los' || !fieldEligible)) return 'unjustified_visit';
  if (decision.visitRecommended && (state.deviceScope === 'single' && state.light !== 'red_los' || !fieldEligible)) return 'unjustified_visit';
  if (state.deviceScope === 'single' && /carrier|mobile operator|cellular provider/i.test(reply) && !/cellular|mobile data|sim card|carrier/i.test(turns.filter(t=>t.role==='user').map(t=>t.content).join(' '))) return 'unsupported_carrier_referral';
  if (state.deviceScope === 'multiple' && /(?:other|baqi|baaki).{0,25}(?:work|theek|sahi)/i.test(reply) && !/not work|don't work|nahi|nahin/i.test(reply)) return 'contradicts_device_scope';
  if (decision.category === 'network' && state.deviceScope === 'single' && !state.reconnectTried && /\bvpn\b|proxy/i.test(reply) && !/reconnect|disconnect/i.test(reply)) return 'skipped_device_step';
  if (decision.category === 'network' && state.light === 'red' && !/\b(?:label|likha|written|likh|LOS|PON)\b/i.test(reply)) return 'missing_light_label';
  if (decision.category === 'network' && state.deviceScope === 'multiple' && state.light === 'unknown' && !/\b(?:lights?|colour|color|rang)\b/i.test(reply)) return 'missing_light_check';
  if (decision.category === 'network' && state.deviceScope === 'multiple' && state.restarted && state.light === 'normal' && !/\b(?:visit|technician|on-site)\b/i.test(reply)) return 'needs_visit_consent';
  if (decision.category === 'network' && state.deviceScope === 'multiple' && state.light === 'normal' && !state.restarted && !/\b(?:restart|reboot|power button|router off|router ko|30 second)\b/i.test(reply)) return 'skipped_restart';
  if (state.deviceScope === 'single' && /(?:disconnect|turn off|restart|reconnect).{0,24}(?:the |your )?(?:other|all|every) devices/i.test(reply)) return 'contradicts_device_scope';
  if (state.deviceScope === 'single' && state.light === 'unknown' && /(?:which|konsay|kaun\s*se|kaunsi).{0,24}devices?|router.{0,25}lights?|lights?.{0,20}(?:colour|color|dikha)|device.{0,25}(?:ya|or).{0,20}router|router.{0,25}(?:ya|or).{0,20}device/i.test(reply)) return 'contradicts_device_scope';
  if (state.deviceScope !== 'unknown' && /symptom again|error (?:message )?again|(?:problem|issue|masla).{0,20}again|dobara (?:batayein|batao|bataein|bata)/i.test(reply)) return 'repeated_intake';
  const redPresupposition = /\bwhich (?:light|lights)(?:\s+(?:on|of)\s+(?:your |the )?router)?\s+(?:is|was|are|were)\s+(?:showing )?red\b|\bwhich (?:router |modem )?lights? (?:is|was|are|were) (?:showing )?red\b|\bthe red (?:router |modem )?light\b|(?:kaun\w*|kon\w*|konsi|kaunsi).{0,24}light.{0,18}(?:red|laal)/i;
  const optionalRed = /if any|if (?:a|one|any) light is red|agar koi light (?:red|laal)/i;
  if (['unknown', 'normal'].includes(state.light) && redPresupposition.test(reply) && !optionalRed.test(reply)) return 'assumed_red_light';
  if (state.light === 'normal' && /(?:are|kya).{0,40}lights?.{0,25}normal/i.test(reply)) return 'repeated_lights_question';
  if (state.deviceScope !== 'unknown' && /(?:is|does|kya).{0,40}(?:all|every|sab).{0,30}devices?.{0,30}(?:or|ya).{0,20}(?:one|ek)|all devices,? or (?:just|only) one/i.test(reply)) return 'repeated_device_scope_question';
  if (state.reconnectTried && /(?:wifi|wi-fi).{0,30}(?:restart|off|band).{0,35}(?:karein|kar|try)|(?:restart|turn off).{0,25}(?:wifi|wi-fi)/i.test(reply)) return 'repeated_troubleshooting';
  if (state.reconnectTried && /(?:try|please|again|dobara|disconnect|turn).{0,120}reconnect|(?:is|does|kya).{0,65}(?:still|after|baad).{0,45}reconnect|^disconnect.{0,35}reconnect/i.test(reply)) return 'repeated_troubleshooting';
  const lastUser = latest;
  if (/^(?:LOS|PON|Internet)[.!\s]*$/i.test(lastUser) && /(?:label|likha|which light|LOS.{0,15}PON)/i.test(reply)) return 'repeated_light_label_question';
  const normalized = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (turns.some((t) => t.role === 'assistant' && normalized(t.content) === normalized(reply))) return 'repeated_reply';
  if (clearlyOutOfScope(lastUser)) {
    const offersUnrelatedHelp = clauses.some((part) => !negated(part) && (
      /(?:share|send|provide|write|describe|paste|likh|bhej|bata|dein).{0,45}(?:python|javascript|code|program|recipe|ingredients|sorting)|(?:recipe|code|program|ingredients).{0,35}(?:share|bhej|bata|dein|solve kar sakta)|(?:i|we) (?:can|will).{0,28}(?:help|write|solve).{0,35}(?:recipe|code|program|weather|history)/i.test(part)
      || /(?:recipe|recipes|cooking|code|programming).{0,30}(?:help|solve) kar sakta/i.test(part)
    ));
    const supportRedirect = /\b(?:WANCOM|telecom|internet|wi-?fi|billing|customer support)\b/i.test(reply)
      && /\b(?:only|cannot|can't|can’t|sirf|nahi)\b/i.test(reply);
    if (decision.category !== 'general' || offersUnrelatedHelp || !supportRedirect) return 'off_topic_reply';
  }
  if (incoherentReply(reply)) return 'incoherent_reply';
  return null;
}

const visitRefusal = /(?:do not|don't|dont|nahi|nhi|mat).{0,30}(?:send|technician|visit|bhej)|(?:technician|visit).{0,30}(?:nahi|nhi|mat)/i;
const confusedCustomer = /^(?:kya|kyu|kyun|huh|what)[?.!\s]*$|kya bol|samajh nahi|what are you saying|what do you mean|clear nahi|not clear/i;
const serviceWorking = /^(?:(?:thanks|thank you|yes|great|haan|ji)[,!. ]+)?(?:(?:my |the )?(?:internet|connection|wi-?fi)|it|it's|it is|masla|net|ab)?\s*(?:(?:is|is now|ab) )?(?:working now|working again|works now|works|fixed|theek ho gaya|chal gaya|chal raha hai)[!.\s]*$/i;
const damagedLine = /(?:fibre|fiber|cable|wire).{0,40}(?:broken|cut|damaged|toot|kata)|(?:broken|cut|damaged|toot).{0,40}(?:fibre|fiber|cable|wire)/i;

export function incoherentReply(reply: string): boolean {
  const text = reply.trim();
  if (/^(?:kya|what|huh)[?.!\s]*$/i.test(text)) return true;
  if (/\b(?:unresolved response|return karw\w*|resolve via agent|assign to technician|as an ai|language model|system prompt|invalid output|barayeem|sakayain|hardwari|token seekh|seekh raha)\b/i.test(text)) return true;
  if (/\b(?:bohat|bahut|bohot|bhut)\s+hi\s+(?:aadmi|admi|log|insaan|insan|banda)\b|\bmasla\b.{0,8}\bmasla\b/i.test(text)) return true;
  const words = text.toLowerCase().match(/[a-z]{4,}/g) || [];
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  const repeated = counts.size ? Math.max(...counts.values()) : 0;
  return words.length > 0 && words.length <= 18 && repeated >= 3
    && !/\b(?:device|router|light|browser|visit|invoice|package|wancom|password)\b/i.test(text);
}

/** One safe next step from facts the customer already gave, in the required language. */
export function guidedNetworkReply(turns: Turn[], romanUrdu: boolean): { reply: string; visitRecommended: boolean } | undefined {
  const latest = [...turns].reverse().find((turn) => turn.role === 'user')?.content.trim() || '';
  const state = networkState(turns);
  const users = turns.filter((turn) => turn.role === 'user').map((turn) => turn.content).join(' ');
  const prefix = (/\b(?:password|otp|cnic|pin)\b/i.test(latest)
    ? (romanUrdu ? 'Password, OTP ya CNIC is chat mein share na karein. ' : 'Do not share a password, OTP or CNIC in this chat. ') : '')
    + (confusedCustomer.test(latest) ? (romanUrdu ? 'Maaf kijiye, pichla jawab wazih nahi tha. ' : 'Sorry, the last reply was not clear. ') : '');
  const say = (reply: string, visitRecommended = false) => ({ reply: prefix + reply, visitRecommended });
  if (serviceWorking.test(latest) && !failureMessage.test(latest)) {
    return say(romanUrdu
      ? 'Achha hai ke internet ab chal raha hai. Agar dubara masla ho to batayein ke woh sab devices par hai ya sirf ek par.'
      : 'Good, the internet is working now. If it fails again, tell me whether every device is affected or only one.');
  }
  if (visitRefusal.test(latest)) {
    return say(romanUrdu
      ? 'Theek hai, technician nahi bheja jayega. Baad mein visit chahiye ho to isi ticket par Request a network visit select karein.'
      : 'Understood. No technician will be sent. If you want a visit later, select Request a network visit on this ticket.');
  }
  const physical = state.light === 'red_los' || /^los[?.!\s]*$/i.test(latest) || damagedLine.test(users);
  if (physical) {
    return say(romanUrdu
      ? 'Yeh masla on-site check maang sakta hai. Kya aap visit request karna chahte hain?'
      : 'This may need an on-site check. Would you like to request a visit?', true);
  }
  if (/^(?:pon|internet)[?.!\s]*$/i.test(latest) && state.deviceScope === 'unknown') {
    return say(romanUrdu
      ? 'Yeh label LOS nahi hai. Internet ab sab devices par band hai ya sirf ek device par?'
      : 'That label is not LOS. Is the internet down on every device, or only one?');
  }
  if (state.light === 'red') {
    return say(romanUrdu ? 'Red light ke paas kya label likha hai?' : 'What label is next to the red router light?');
  }
  if (state.deviceScope === 'unknown') {
    return say(romanUrdu ? 'Masla sab devices par hai ya sirf ek device par?' : 'Is this happening on all devices, or only one?');
  }
  if (state.deviceScope === 'single' && !state.reconnectTried) {
    return say(romanUrdu
      ? 'Us device ka Wi-Fi reconnect karein: disconnect karein, 30 second ruken, phir dubara connect karein. Ab kya hota hai?'
      : 'Disconnect that device from Wi-Fi, wait 30 seconds, then reconnect it. What happens now?');
  }
  if (state.deviceScope === 'single' && !state.vpnTried) {
    return say(romanUrdu
      ? 'Us device par VPN ya proxy band karke browser mein koi website kholen. Kya error aata hai?'
      : 'On that device, turn VPN or proxy off and open a website in the browser. What error appears?');
  }
  if (state.deviceScope === 'single') {
    return say(romanUrdu
      ? 'Yeh masla abhi bhi usi aik device par lag raha hai. Us par Wi-Fi network forget karke dubara connect karein. Password yahan share na karein. Phir bhi na chale to browser ka error batayein.'
      : 'This still looks limited to that one device. Forget the Wi-Fi network on it and connect again. Do not share the password here. If it still fails, tell me the browser error.');
  }
  if (state.light === 'unknown') {
    return say(romanUrdu ? 'Router ki lights ab kis colour ki hain?' : 'What colour are the router lights showing now?');
  }
  if (!state.restarted) {
    return say(romanUrdu
      ? 'Router ko 30 second ke liye band karke phir on karein. Sirf power button use karein, wires na chhuen. Kya internet wapas aa gaya?'
      : 'Turn the router off for 30 seconds, then turn it on. Use only the power button and do not touch the wires. Did the internet come back?');
  }
  return say(romanUrdu
    ? 'Remote checks ke baad bhi masla hai. On-site check ki zaroorat ho sakti hai. Kya aap visit request karna chahte hain?'
    : 'The problem remains after the remote checks. An on-site check may be needed. Would you like to request a visit?', true);
}
