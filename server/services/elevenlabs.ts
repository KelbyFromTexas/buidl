// ElevenLabs: voices, music and recorded sounds. Prices: elevenlabs.io/pricing/api.
import { HttpError } from '../errors.ts';
import { bytes, order } from './common.ts';
import type { Order, Service } from './common.ts';

const VOICE_PER_LETTER = 0.08 / 1000, MUSIC_PER_SECOND = 0.15 / 60, SOUND_PER_SECOND = 0.12 / 60;
const MUSIC_SECONDS = 30, LONGEST_SOUND = 30;
const BYTES_PER_SECOND = 16_000; // of mp3_44100_128

export function elevenlabs(o: { key: string; url?: string; voice?: string }): Service {
  const base = o.url ?? 'https://api.elevenlabs.io';
  const headers = { 'xi-api-key': o.key, 'Content-Type': 'application/json' };
  const price: Service['price'] = (kind, prompt) => (kind === 'voice' ? prompt.length * VOICE_PER_LETTER : kind === 'music' ? MUSIC_SECONDS * MUSIC_PER_SECOND : LONGEST_SOUND * SOUND_PER_SECOND);
  const ask = async (at: string, body: object, job: Order) => bytes(await order('ElevenLabs', `${base}/v1/${at}?output_format=mp3_44100_128`, { method: 'POST', headers, body: JSON.stringify(body) }, job, price(job.kind, job.prompt, false),
    (_, b) => (b?.detail?.code === 'insufficient_credits' ? 'ElevenLabs is out of credits' : undefined)));
  return {
    id: 'elevenlabs', name: 'ElevenLabs', makes: ['voice', 'music', 'sound'], price,
    // models are named each time: the ones used when none is named are being switched off in early 2027
    async run(job) {
      if (job.kind === 'voice') {
        job.say('Speaking');
        const voice = o.voice || ((await (await order('ElevenLabs', `${base}/v2/voices?page_size=1`, { headers }, job, 0, () => undefined)).json()) as { voices?: { voice_id: string }[] }).voices?.[0]?.voice_id;
        if (!voice) throw new HttpError(502, 'The ElevenLabs account has no voices');
        return job.keep(await ask(`text-to-speech/${encodeURIComponent(voice)}`, { text: job.prompt, model_id: 'eleven_multilingual_v2' }, job));
      }
      if (job.kind === 'music') {
        job.say('Composing');
        return job.keep(await ask('music', { prompt: job.prompt, music_length_ms: MUSIC_SECONDS * 1000, force_instrumental: true, model_id: 'music_v2_5' }, job));
      }
      job.say('Recording');
      const sound = await ask('sound-generation', { text: job.prompt, model_id: 'eleven_text_to_sound_v3' }, job);
      job.bill((Math.min(LONGEST_SOUND, sound.length / BYTES_PER_SECOND) - LONGEST_SOUND) * SOUND_PER_SECOND); // it picks the length, so that is known only now
      return job.keep(sound);
    },
  };
}
