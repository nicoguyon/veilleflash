// Called by Vercel Cron daily — checks schedule config before running
import { AwsClient } from 'aws4fetch';

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const CRON_SECRET = process.env.CRON_SECRET;
const RECIPIENT_EMAIL = process.env.RECIPIENT_EMAIL || 'nicoguyon@gmail.com';

const R2_URL = `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const BUCKET = process.env.R2_BUCKET_NAME || 'eram';

async function getSchedule() {
  try {
    const r2 = new AwsClient({
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    });
    const resp = await r2.fetch(`${R2_URL}/${BUCKET}/veilleflash/schedule.json`);
    if (!resp.ok) return null;
    return await resp.json();
  } catch (e) { return null; }
}

const DAY_NAMES = ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];

function shouldRunToday(config) {
  if (!config) return true; // no config = run daily as fallback
  const todayName = DAY_NAMES[new Date().getDay()];
  const freq = config.frequency;
  if (freq === 'daily') return true;
  if (freq === 'biweekly') return todayName === config.day || todayName === config.day2;
  if (freq === 'weekly') return todayName === config.day;
  if (freq === 'monthly') return new Date().getDate() === 1;
  return true;
}

async function callClaude(messages, tools, maxTokens = 4096) {
  const body = { model: 'claude-sonnet-4-5-20250929', max_tokens: maxTokens, messages };
  if (tools) body.tools = tools;
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`Claude API ${response.status}`);
  const data = await response.json();
  let text = '';
  for (const block of data.content) { if (block.type === 'text') text += block.text; }
  return text;
}

function extractJSON(text) {
  text = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
  const s = text.indexOf('{'), e = text.lastIndexOf('}');
  if (s === -1 || e === -1) throw new Error('No JSON');
  let j = text.substring(s, e + 1);
  j = j.replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(j); } catch(_) {
    j = j.replace(/[\x00-\x1f\x7f]/g, ch => ch==='\n'?'\\n':ch==='\r'?'\\r':ch==='\t'?'\\t':'');
    return JSON.parse(j);
  }
}

function buildEmailHTML(articles, today) {
  const top = articles.filter(a => a.relevance === 'haute').slice(0, 3);
  const other = articles.filter(a => !top.includes(a)).slice(0, 3);
  const topItems = top.map(a => `<tr><td style="padding:6px 0;font-size:14px;color:#334155;line-height:1.6">&#8250; <strong style="color:#0f172a">${a.title}</strong> <span style="color:#64748b">(${a.source})</span><br><span style="font-size:13px;color:#64748b">${a.excerpt}</span></td></tr>`).join('');
  const otherItems = other.map(a => `<tr><td style="padding:4px 0;font-size:13px;color:#475569;line-height:1.5">&#8250; ${a.title} <span style="color:#94a3b8">(${a.source})</span></td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a"><div style="max-width:600px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)"><div style="text-align:center;padding:24px;background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff"><h1 style="font-size:22px;margin:0 0 4px;font-weight:800">&#9889; VeilleFlash</h1><p style="font-size:13px;margin:0;opacity:.85">Votre veille IA &middot; ${today}</p></div><div style="padding:24px"><h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128293; A la une</h2><table style="width:100%;border-collapse:collapse">${topItems}</table><h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:24px 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128161; A retenir aussi</h2><table style="width:100%;border-collapse:collapse">${otherItems}</table><div style="margin-top:24px;padding:16px;background:#f8fafc;border-radius:8px;text-align:center"><p style="font-size:13px;color:#475569;margin:0">&#127911; La synthese audio est en piece jointe</p></div></div><div style="text-align:center;padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0"><p style="font-size:11px;color:#94a3b8;margin:0">VeilleFlash &middot; Veille IA automatisee</p></div></div></div></body></html>`;
}

export default async function handler(req, res) {
  // Verify cron secret
  if (CRON_SECRET && req.headers.authorization !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // Check if today is a scheduled day
  const schedule = await getSchedule();
  const todayName = DAY_NAMES[new Date().getDay()];
  if (!shouldRunToday(schedule)) {
    console.log(`[CRON] Skipped — ${todayName} not in schedule`);
    return res.status(200).json({ skipped: true, reason: `${todayName} not scheduled` });
  }

  const recipientEmail = schedule?.email || RECIPIENT_EMAIL;
  const today = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  console.log(`[CRON] ${today} (${todayName}) — Pipeline VeilleFlash → ${recipientEmail}`);

  try {
    // 1. Fetch news
    console.log('[CRON] 1/3 Fetching news...');
    const text = await callClaude([{
      role: 'user',
      content: `Tu es un assistant de veille technologique. Nous sommes le ${today}. Recherche les actualites IA/tech des dernieres 48h. Renvoie UNIQUEMENT un JSON brut : {"articles":[{"title":"","source":"","sourceColor":"#hex","author":"","date":"${today}","relTime":"","relevance":"haute|moyenne|basse","cat":"IA|Tech|Business|Science|Startups","excerpt":"","readMin":4,"icon":"fa-robot","url":""}],"transcript":"Synthese audio ~400 mots en francais commencant par Bonjour et bienvenue dans votre synthese VeilleFlash du ${today}."} 8-10 articles reels. AUCUN texte hors JSON.`
    }], [{ type: 'web_search_20250305', name: 'web_search', max_uses: 10 }]);

    const newsData = extractJSON(text);
    const emailHtml = buildEmailHTML(newsData.articles || [], today);

    // 2. Generate audio
    console.log('[CRON] 2/3 Generating audio...');
    let attachments = [];
    if (newsData.transcript) {
      try {
        const audioResp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`, {
          method: 'POST',
          headers: { 'xi-api-key': ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: newsData.transcript, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.75 } })
        });
        if (audioResp.ok) {
          const buf = Buffer.from(await audioResp.arrayBuffer());
          attachments.push({ filename: `veilleflash-${new Date().toISOString().slice(0,10)}.mp3`, content: buf.toString('base64') });
          console.log(`[CRON] Audio: ${Math.round(buf.length/1024)}KB`);
        }
      } catch (e) { console.error('[CRON] Audio failed:', e.message); }
    }

    // 3. Send email
    console.log('[CRON] 3/3 Sending email...');
    const emailBody = {
      from: 'VeilleFlash <onboarding@resend.dev>',
      to: [recipientEmail],
      subject: `VeilleFlash - Digest du ${today}`,
      html: emailHtml
    };
    if (attachments.length) emailBody.attachments = attachments;

    const emailResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(emailBody)
    });
    const emailData = await emailResp.json();
    if (!emailResp.ok) throw new Error(emailData.message || JSON.stringify(emailData));

    console.log(`[CRON] Done! Email ID: ${emailData.id}`);
    res.status(200).json({ success: true, emailId: emailData.id, articles: newsData.articles?.length || 0 });

  } catch (err) {
    console.error('[CRON] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
}
