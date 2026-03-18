const express = require('express');
const path = require('path');
const fs = require('fs');
const cron = require('node-cron');
const app = express();
const PORT = 3456;
const CONFIG_PATH = path.join(__dirname, 'schedule-config.json');

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname)));

// ─── API Keys (from environment variables) ───
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
const RESEND_API_KEY = process.env.RESEND_API_KEY;

// ─── Helper: call Claude API ───
async function callClaude(messages, tools = null, maxTokens = 4096) {
  const body = {
    model: 'claude-sonnet-4-5-20250929',
    max_tokens: maxTokens,
    messages
  };
  if (tools) body.tools = tools;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Claude API ${response.status}: ${errText}`);
  }

  const data = await response.json();
  let text = '';
  for (const block of data.content) {
    if (block.type === 'text') text += block.text;
  }
  return text;
}

// ─── Helper: extract JSON from text ───
function extractJSON(text) {
  text = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON found');
  return JSON.parse(text.substring(start, end + 1));
}

// ─── Helper: build email HTML from articles ───
function buildEmailHTML(articles, today) {
  const topArticles = articles.filter(a => a.relevance === 'haute').slice(0, 3);
  const otherArticles = articles.filter(a => a.relevance !== 'haute' || !topArticles.includes(a)).slice(0, 3);

  const topItems = topArticles.map(a =>
    `<tr><td style="padding:6px 0;font-size:14px;color:#334155;line-height:1.6">&#8250; <strong style="color:#0f172a">${a.title}</strong> <span style="color:#64748b">(${a.source})</span><br><span style="font-size:13px;color:#64748b">${a.excerpt}</span></td></tr>`
  ).join('');

  const otherItems = otherArticles.map(a =>
    `<tr><td style="padding:4px 0;font-size:13px;color:#475569;line-height:1.5">&#8250; ${a.title} <span style="color:#94a3b8">(${a.source})</span></td></tr>`
  ).join('');

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:600px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
    <div style="text-align:center;padding:24px;background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff">
      <h1 style="font-size:22px;margin:0 0 4px;font-weight:800">&#9889; VeilleFlash</h1>
      <p style="font-size:13px;margin:0;opacity:.85">Votre veille IA quotidienne &middot; ${today}</p>
    </div>
    <div style="padding:24px">
      <h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128293; A la une</h2>
      <table style="width:100%;border-collapse:collapse">${topItems}</table>

      <h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:24px 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128161; A retenir aussi</h2>
      <table style="width:100%;border-collapse:collapse">${otherItems}</table>

      <div style="margin-top:24px;padding:16px;background:#f8fafc;border-radius:8px;text-align:center">
        <p style="font-size:13px;color:#475569;margin:0">&#127911; Ecoutez la synthese audio dans votre tableau de bord VeilleFlash</p>
      </div>
    </div>
    <div style="text-align:center;padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0">
      <p style="font-size:11px;color:#94a3b8;margin:0">VeilleFlash &middot; Veille IA automatisee<br>
      <a href="#" style="color:#0284c7;text-decoration:none">Gerer mes preferences</a> &middot; <a href="#" style="color:#0284c7;text-decoration:none">Se desabonner</a></p>
    </div>
  </div>
</div>
</body></html>`;
}

// ─── GET /api/news — Fetch real AI news via Claude + web_search ───
app.get('/api/news', async (_req, res) => {
  try {
    const today = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

    const text = await callClaude([{
      role: 'user',
      content: `Tu es un assistant de veille technologique. Nous sommes le ${today}.

Recherche les actualites les plus recentes et importantes dans le domaine de l'IA et de la tech (dernieres 48h).

Cherche sur plusieurs sources differentes.

Renvoie UNIQUEMENT un JSON brut (pas de markdown, pas de backticks) avec cette structure exacte :
{
  "articles": [
    {
      "title": "Titre",
      "source": "Source",
      "sourceColor": "#hex",
      "author": "Auteur",
      "date": "${today}",
      "relTime": "il y a Xh",
      "relevance": "haute",
      "cat": "IA",
      "excerpt": "Resume court",
      "readMin": 4,
      "icon": "fa-robot",
      "url": "https://..."
    }
  ],
  "digest": {
    "keyPoints": ["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"],
    "trends": [
      {"title": "Tendance", "desc": "Description"}
    ]
  },
  "transcript": "Texte synthese audio ~400 mots en francais"
}

Regles :
- 8 a 10 articles reels et recents
- Categories : IA, Tech, Business, Science, Startups
- Relevance : haute (3-4), moyenne (3-4), basse (2-3)
- Icons possibles : fa-robot, fa-microchip, fa-briefcase, fa-flask, fa-rocket, fa-shield-halved, fa-gavel, fa-landmark, fa-heartbeat, fa-store, fa-atom
- sourceColor : couleurs variees (#22c55e, #3b82f6, #ef4444, #f97316, #a855f7, #ec4899, etc.)
- Le transcript commence par "Bonjour et bienvenue dans votre synthese VeilleFlash du ${today}."
- 3 tendances dans digest.trends
- Pas de HTML dans les champs texte
- AUCUN texte avant ou apres le JSON`
    }], [{
      type: 'web_search_20250305',
      name: 'web_search',
      max_uses: 10
    }]);

    const newsData = extractJSON(text);

    // Generate email HTML server-side from articles
    newsData.emailHtml = buildEmailHTML(newsData.articles || [], today);

    res.json(newsData);

  } catch (err) {
    console.error('News fetch error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/tts — Proxy to ElevenLabs ───
app.post('/api/tts', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Missing text' });

    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`, {
      method: 'POST',
      headers: {
        'xi-api-key': ELEVENLABS_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.5, similarity_boost: 0.75 }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).json({ error: errText });
    }

    const buffer = await response.arrayBuffer();
    res.set('Content-Type', 'audio/mpeg');
    res.send(Buffer.from(buffer));

  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Helper: generate audio via ElevenLabs ───
async function generateAudio(text) {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`, {
    method: 'POST',
    headers: {
      'xi-api-key': ELEVENLABS_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.5, similarity_boost: 0.75 }
    })
  });
  if (!response.ok) throw new Error(`ElevenLabs error ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

// ─── POST /api/send-email — Send email with audio attachment ───
app.post('/api/send-email', async (req, res) => {
  try {
    const { to, subject, html, transcript } = req.body;
    if (!to) return res.status(400).json({ error: 'Missing recipient email' });

    // Generate audio from transcript
    let attachments = [];
    if (transcript) {
      try {
        console.log('Generating audio for email attachment...');
        const audioBuffer = await generateAudio(transcript);
        attachments.push({
          filename: `veilleflash-synthese-${new Date().toISOString().slice(0,10)}.mp3`,
          content: audioBuffer.toString('base64')
        });
        console.log('Audio generated:', Math.round(audioBuffer.length / 1024), 'KB');
      } catch (audioErr) {
        console.error('Audio generation failed (sending without):', audioErr.message);
      }
    }

    const emailBody = {
      from: 'VeilleFlash <onboarding@resend.dev>',
      to: [to],
      subject: subject || `VeilleFlash - Digest du ${new Date().toLocaleDateString('fr-FR')}`,
      html: html || '<p>Contenu non disponible</p>'
    };
    if (attachments.length > 0) emailBody.attachments = attachments;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(emailBody)
    });

    const data = await response.json();
    if (!response.ok) return res.status(response.status).json(data);
    res.json(data);

  } catch (err) {
    console.error('Email error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── SCHEDULING ───
let scheduledTask = null;
let scheduleConfig = null;

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      scheduleConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return scheduleConfig;
    }
  } catch (e) { console.error('Config load error:', e.message); }
  return null;
}

function saveConfig(config) {
  scheduleConfig = config;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// Convert schedule config to cron expression
function toCron(config) {
  const [hour, minute] = config.time.split(':').map(Number);
  const dayMap = { Lundi: 1, Mardi: 2, Mercredi: 3, Jeudi: 4, Vendredi: 5, Samedi: 6, Dimanche: 0 };
  const dow = dayMap[config.day] ?? '*';

  switch (config.frequency) {
    case 'daily':    return `${minute} ${hour} * * *`;
    case 'weekly':   return `${minute} ${hour} * * ${dow}`;
    case 'bimonthly': return `${minute} ${hour} 1,15 * *`;
    case 'monthly':  return `${minute} ${hour} 1 * *`;
    default:         return `${minute} ${hour} * * *`;
  }
}

// Run the full pipeline: fetch news → generate audio → send email
async function runScheduledSend(config) {
  const today = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  console.log(`\n📬 [${new Date().toLocaleTimeString('fr-FR')}] Envoi programme lance pour ${config.email}...`);

  try {
    // 1. Fetch fresh news
    console.log('  1/3 Recherche actualites via Claude...');
    const text = await callClaude([{
      role: 'user',
      content: `Tu es un assistant de veille technologique. Nous sommes le ${today}.

Recherche les actualites les plus recentes et importantes dans le domaine de l'IA et de la tech (dernieres 48h).

Cherche sur plusieurs sources differentes.

Renvoie UNIQUEMENT un JSON brut (pas de markdown, pas de backticks) avec cette structure exacte :
{
  "articles": [
    {
      "title": "Titre",
      "source": "Source",
      "sourceColor": "#hex",
      "author": "Auteur",
      "date": "${today}",
      "relTime": "il y a Xh",
      "relevance": "haute",
      "cat": "IA",
      "excerpt": "Resume court",
      "readMin": 4,
      "icon": "fa-robot",
      "url": "https://..."
    }
  ],
  "digest": {
    "keyPoints": ["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"],
    "trends": [
      {"title": "Tendance", "desc": "Description"}
    ]
  },
  "transcript": "Texte synthese audio ~400 mots en francais"
}

Regles :
- 8 a 10 articles reels et recents
- Categories : IA, Tech, Business, Science, Startups
- Relevance : haute (3-4), moyenne (3-4), basse (2-3)
- Le transcript commence par "Bonjour et bienvenue dans votre synthese VeilleFlash du ${today}."
- 3 tendances dans digest.trends
- Pas de HTML dans les champs texte
- AUCUN texte avant ou apres le JSON`
    }], [{
      type: 'web_search_20250305',
      name: 'web_search',
      max_uses: 10
    }]);

    const newsData = extractJSON(text);
    const emailHtml = buildEmailHTML(newsData.articles || [], today);
    const transcript = newsData.transcript || '';

    // 2. Generate audio
    console.log('  2/3 Generation audio ElevenLabs...');
    let attachments = [];
    if (transcript) {
      try {
        const audioBuffer = await generateAudio(transcript);
        attachments.push({
          filename: `veilleflash-synthese-${new Date().toISOString().slice(0,10)}.mp3`,
          content: audioBuffer.toString('base64')
        });
        console.log(`  Audio: ${Math.round(audioBuffer.length / 1024)} KB`);
      } catch (audioErr) {
        console.error('  Audio failed:', audioErr.message);
      }
    }

    // 3. Send email
    console.log('  3/3 Envoi email via Resend...');
    const emailBody = {
      from: 'VeilleFlash <onboarding@resend.dev>',
      to: [config.email],
      subject: `VeilleFlash - Digest du ${today}`,
      html: emailHtml
    };
    if (attachments.length > 0) emailBody.attachments = attachments;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(emailBody)
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.message || JSON.stringify(data));

    console.log(`  ✅ Email envoye ! (ID: ${data.id})\n`);

  } catch (err) {
    console.error(`  ❌ Erreur envoi programme: ${err.message}\n`);
  }
}

function startSchedule(config) {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }

  const cronExpr = toCron(config);
  console.log(`📅 Programmation: "${cronExpr}" → ${config.email}`);
  console.log(`   Frequence: ${config.frequency}, Jour: ${config.day}, Heure: ${config.time}`);

  scheduledTask = cron.schedule(cronExpr, () => {
    runScheduledSend(config);
  });

  console.log('   ✅ Cron actif\n');
}

// ─── GET /api/schedule — Get current schedule config ───
app.get('/api/schedule', (_req, res) => {
  const config = loadConfig();
  res.json({ active: !!scheduledTask, config: config || null });
});

// ─── POST /api/schedule — Save and start schedule ───
app.post('/api/schedule', (req, res) => {
  const { email, frequency, day, time } = req.body;
  if (!email || !email.includes('@')) return res.status(400).json({ error: 'Email invalide' });

  const config = { email, frequency: frequency || 'daily', day: day || 'Lundi', time: time || '08:00' };
  saveConfig(config);
  startSchedule(config);

  res.json({ success: true, config, cron: toCron(config) });
});

// ─── DELETE /api/schedule — Stop schedule ───
app.delete('/api/schedule', (_req, res) => {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
  if (fs.existsSync(CONFIG_PATH)) fs.unlinkSync(CONFIG_PATH);
  scheduleConfig = null;
  res.json({ success: true, message: 'Programmation desactivee' });
});

// ─── Boot: restore schedule if config exists ───
const savedConfig = loadConfig();
if (savedConfig) {
  console.log('Restauration de la programmation sauvegardee...');
  startSchedule(savedConfig);
}

app.listen(PORT, () => {
  console.log(`⚡ VeilleFlash server running at http://localhost:${PORT}\n`);
});
