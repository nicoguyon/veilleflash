import { AwsClient } from 'aws4fetch';

const R2_URL = `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const BUCKET = process.env.R2_BUCKET_NAME || 'eram';
const KEY = 'veilleflash/schedule.json';

function getR2() {
  return new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  });
}

async function getSchedule() {
  try {
    const r2 = getR2();
    const resp = await r2.fetch(`${R2_URL}/${BUCKET}/${KEY}`);
    if (!resp.ok) return null;
    return await resp.json();
  } catch (e) {
    console.error('R2 read:', e.message);
    return null;
  }
}

async function saveSchedule(config) {
  const r2 = getR2();
  const resp = await r2.fetch(`${R2_URL}/${BUCKET}/${KEY}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!resp.ok) throw new Error(`R2 write ${resp.status}`);
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const config = await getSchedule();
    return res.status(200).json({ active: !!config, config });
  }

  if (req.method === 'POST') {
    const { email, frequency, day, day2, time } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Email invalide' });
    }
    const config = { email, frequency, day, day2, time };
    await saveSchedule(config);
    return res.status(200).json({ success: true, config });
  }

  res.status(405).json({ error: 'Method not allowed' });
}
