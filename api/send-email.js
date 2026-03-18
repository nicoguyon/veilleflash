const RESEND_API_KEY = process.env.RESEND_API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';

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

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  try {
    const { to, subject, html, transcript } = req.body;
    if (!to) return res.status(400).json({ error: 'Missing recipient email' });

    let attachments = [];
    if (transcript) {
      try {
        const audioBuffer = await generateAudio(transcript);
        attachments.push({
          filename: `veilleflash-synthese-${new Date().toISOString().slice(0,10)}.mp3`,
          content: audioBuffer.toString('base64')
        });
      } catch (audioErr) {
        console.error('Audio failed:', audioErr.message);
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
    res.status(200).json(data);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
