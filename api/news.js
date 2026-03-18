const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

async function callClaude(messages, tools, maxTokens = 4096) {
  const body = { model: 'claude-sonnet-4-5-20250929', max_tokens: maxTokens, messages };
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

  if (!response.ok) throw new Error(`Claude API ${response.status}`);
  const data = await response.json();
  let text = '';
  for (const block of data.content) {
    if (block.type === 'text') text += block.text;
  }
  return text;
}

function extractJSON(text) {
  text = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON found');
  let jsonStr = text.substring(start, end + 1);
  // Fix trailing commas
  jsonStr = jsonStr.replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    // Fix unescaped control chars in string values by replacing them
    jsonStr = jsonStr.replace(/[\x00-\x1f\x7f]/g, (ch) => {
      if (ch === '\n') return '\\n';
      if (ch === '\r') return '\\r';
      if (ch === '\t') return '\\t';
      return '';
    });
    return JSON.parse(jsonStr);
  }
}

function buildEmailHTML(articles, today) {
  const top = articles.filter(a => a.relevance === 'haute').slice(0, 3);
  const other = articles.filter(a => !top.includes(a)).slice(0, 3);

  const topItems = top.map(a =>
    `<tr><td style="padding:6px 0;font-size:14px;color:#334155;line-height:1.6">&#8250; <strong style="color:#0f172a">${a.title}</strong> <span style="color:#64748b">(${a.source})</span><br><span style="font-size:13px;color:#64748b">${a.excerpt}</span></td></tr>`
  ).join('');
  const otherItems = other.map(a =>
    `<tr><td style="padding:4px 0;font-size:13px;color:#475569;line-height:1.5">&#8250; ${a.title} <span style="color:#94a3b8">(${a.source})</span></td></tr>`
  ).join('');

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<div style="max-width:600px;margin:0 auto;padding:24px">
  <div style="background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
    <div style="text-align:center;padding:24px;background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff">
      <h1 style="font-size:22px;margin:0 0 4px;font-weight:800">&#9889; VeilleFlash</h1>
      <p style="font-size:13px;margin:0;opacity:.85">Votre veille IA &middot; ${today}</p>
    </div>
    <div style="padding:24px">
      <h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:0 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128293; A la une</h2>
      <table style="width:100%;border-collapse:collapse">${topItems}</table>
      <h2 style="color:#0284c7;font-size:16px;font-weight:700;margin:24px 0 12px;padding-bottom:8px;border-bottom:2px solid #e2e8f0">&#128161; A retenir aussi</h2>
      <table style="width:100%;border-collapse:collapse">${otherItems}</table>
      <div style="margin-top:24px;padding:16px;background:#f8fafc;border-radius:8px;text-align:center">
        <p style="font-size:13px;color:#475569;margin:0">&#127911; La synthese audio est en piece jointe de cet email</p>
      </div>
    </div>
    <div style="text-align:center;padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0">
      <p style="font-size:11px;color:#94a3b8;margin:0">VeilleFlash &middot; Veille IA automatisee</p>
    </div>
  </div>
</div>
</body></html>`;
}

export default async function handler(req, res) {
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
    newsData.emailHtml = buildEmailHTML(newsData.articles || [], today);
    res.status(200).json(newsData);

  } catch (err) {
    console.error('News error:', err.message);
    res.status(500).json({ error: err.message });
  }
}
