// Original WANCOM examples grouped by support intent. External datasets are not needed at runtime.
const diagnosticExamples = [
  { previousQuestion: 'Is the issue on one device or all devices?', customerReply: 'All my devices are affected.', meaning: 'multiple devices', nextAction: 'Check router light if unknown' },
  { previousQuestion: 'Kitne devices affected hain?', customerReply: 'Saare devices pe masla hai.', meaning: 'multiple devices', nextAction: 'Check router light if unknown' },
  { previousQuestion: 'Is the issue on one device or all devices?', customerReply: 'Sirf ek mobile pe.', meaning: 'one device', nextAction: 'Troubleshoot that device' },
  { previousQuestion: 'Did reconnecting to Wi-Fi fix it?', customerReply: 'Nahi, abhi bhi masla hai.', meaning: 'reconnect failed', nextAction: 'Continue from the failed step' },
  { previousQuestion: 'What label is next to the red light?', customerReply: 'LOS.', meaning: 'red LOS reported', nextAction: 'Use the reported label without assuming the cause' },
  { previousQuestion: 'What happened to the fibre line?', customerReply: 'Shayad cable toot gayi.', meaning: 'possible damage', nextAction: 'Clarify whether damage was observed' },
  { previousQuestion: 'What happened to the fibre line?', customerReply: 'The outside fibre is visibly broken.', meaning: 'reported damage', nextAction: 'Backend checks billing and handles the repair visit' },
];
const billingExamples = [
  { previousQuestion: 'How can I help with billing?', customerReply: 'Show my latest invoice.', meaning: 'invoice statement', nextAction: 'Use verified invoice' },
  { previousQuestion: 'Aapko bill mein kis cheez ki madad chahiye?', customerReply: 'Meri payment ka status kya hai?', meaning: 'payment status', nextAction: 'Check account records' },
  { previousQuestion: 'Are you asking about the bill or about account credit?', customerReply: 'Kya maine advance mein payment ki?', meaning: 'advance payment', nextAction: 'Check advance ledger and available credit' },
];

export const supportExamples = (category: string) => category === 'billing' ? billingExamples : diagnosticExamples;

export function normalizeDeviceAnswer(text: string): string {
  return text.toLowerCase().replace(/\bde\s*ice\b/g, 'device').replace(/\b(?:sare|saaray)\b/g, 'saare')
    .replace(/\b(?:aik|eik)\b/g, 'ek').replace(/[.!?,]+$/g, '').trim();
}

export const stillUnresolved = /^(?:(?:no|nahi|nahin|nhi)[, ]+)?(?:abhi bhi masla hai|masla abhi bhi hai|abhi bhi (?:hal nahi hua|kaam nahi kar raha)|phir bhi (?:wahi masla hai|nahi chal raha))[.!?\s]*$/i;

export const ticketStatusQuestion = /\b(?:(?:register|open|create|drop|log|check|status)\b.{0,24}\b(?:ticket|complaint)|(?:ticket|complaint|shikayat)\b.{0,25}\b(?:register|open|create|drop|log|darj|status|update))\b/i;
