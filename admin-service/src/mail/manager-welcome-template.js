const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function managerWelcomeEmail({ name, username, email, password, location, portalUrl, preview = false }) {
  let url;
  try { url = new URL('/login', portalUrl); }
  catch { throw new Error('Configure an HTTPS staff portal URL, or localhost for development.'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('Configure an HTTPS staff portal URL, or localhost for development.');
  }
  const identity = username || email;
  const subject = preview ? 'WANCOM — Manager welcome email preview' : 'Welcome to WANCOM — Your manager portal access';
  const text = `${preview ? 'EMAIL PREVIEW — No manager account was created. These sample credentials do not work.\n\n' : ''}Hello ${name},\n\nYour WANCOM manager account is ready.\nAssigned location: ${location || 'Your assigned WANCOM branch'}\n\nUsername: ${identity}\nEmail: ${email}\nPassword: ${password}\n\nOpen your manager portal: ${url.href}\n\nKeep these sign-in details private. Contact WANCOM support if you need help.\nWANCOM Support`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title>
<style>@media only screen and (max-width:600px){.outer{padding:16px 8px!important}.body{padding:28px 22px!important}.title{font-size:28px!important}.portal-button{display:block!important;text-align:center!important}}</style></head>
<body style="margin:0;padding:0;background:#f1f5f2;color:#193b30;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Your manager portal login and assigned WANCOM location.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td class="outer" align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #dce7df;border-radius:16px;overflow:hidden">
<tr><td style="padding:25px 32px;background:#123f32;color:#ffffff"><span style="font-size:25px;font-weight:800;letter-spacing:2px">WANCOM</span><span style="display:block;margin-top:6px;font-size:12px;letter-spacing:1px;color:#b9d9c7">MANAGER PORTAL</span></td></tr>
<tr><td class="body" style="padding:36px 32px">
${preview ? '<p style="margin:0 0 24px;padding:12px;background:#fff3d9;color:#775513;font-size:14px;line-height:1.6"><strong>Email preview only.</strong> No manager account was created. The credentials below are samples.</p>' : ''}
<span style="display:inline-block;padding:7px 11px;border-radius:6px;background:#e7f3eb;color:#216344;font-size:12px;font-weight:700;letter-spacing:1px">YOUR BRANCH. YOUR WORKSPACE.</span>
<h1 class="title" style="margin:22px 0 16px;font-size:32px;line-height:1.2;letter-spacing:-1px;color:#123f32">Welcome to the team,<br>${escape(name)}.</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.7;color:#52685e">Your manager account is ready. Sign in to view your branch, manage daily work and keep track of customer requests.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:26px;background:#f5f8f5;border:1px solid #dce7df;border-radius:10px">
<tr><td style="padding:18px 20px;border-bottom:1px solid #dce7df"><span style="font-size:12px;color:#60736a">ASSIGNED LOCATION</span><strong style="display:block;margin-top:7px;font-size:16px;color:#193b30">${escape(location || 'Your assigned WANCOM branch')}</strong></td></tr>
<tr><td style="padding:18px 20px"><span style="font-size:12px;color:#60736a">USERNAME</span><strong style="display:block;margin-top:7px;font-size:17px;overflow-wrap:anywhere">${escape(identity)}</strong></td></tr>
<tr><td style="padding:0 20px 18px"><span style="font-size:12px;color:#60736a">EMAIL</span><span style="display:block;margin-top:7px;font-size:15px;overflow-wrap:anywhere">${escape(email)}</span></td></tr>
<tr><td style="padding:0 20px 20px"><span style="font-size:12px;color:#60736a">PASSWORD</span><code style="display:block;margin-top:8px;padding:12px;background:#ffffff;border:1px solid #dce7df;border-radius:6px;font-size:17px;line-height:1.5;font-family:Consolas,monospace;word-break:break-all">${escape(password)}</code></td></tr>
</table>
<a class="portal-button" href="${escape(url.href)}" style="display:inline-block;padding:15px 24px;background:#176447;color:#ffffff;text-decoration:none;border-radius:8px;font-size:15px;font-weight:700">Open manager portal</a>
<p style="margin:20px 0 0;font-size:13px;line-height:1.7;color:#60736a">Or copy this address into your browser:<br><a href="${escape(url.href)}" style="color:#176447;overflow-wrap:anywhere">${escape(url.href)}</a></p>
<p style="margin:26px 0 0;padding-top:22px;border-top:1px solid #e2eae4;font-size:14px;line-height:1.7;color:#52685e">Keep these sign-in details private. If you need help accessing your account, contact WANCOM support.</p>
</td></tr>
<tr><td style="padding:20px 32px;background:#f7faf7;border-top:1px solid #e2eae4;font-size:12px;line-height:1.7;color:#60736a"><strong style="color:#193b30">WANCOM Support</strong><br>This email was sent because a WANCOM administrator created a manager account${preview ? ' preview' : ' for you'}.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
