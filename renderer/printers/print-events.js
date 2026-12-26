/**
 * printers/print-events.js — what just happened to a print: finished, failed, or
 * stopped on a problem.
 *
 * Fed with each printer's normalised job every time its data arrives (never from
 * requestAnimationFrame: a window that is closed or hidden runs no frame, and a
 * print that ends then must still be seen). No DOM, no timer, no brand knowledge:
 * the caller passes the clock, so the same rules can be played in a test.
 *
 * Rules worth knowing before changing them:
 *   • A printer first seen already finished or failed says nothing: that print ended
 *     before Studio was looking.
 *   • No job at all (the printer is offline) changes nothing: a reconnection picks the
 *     running print up where it was.
 *   • "Idle" is believed only once it lasts. After a reconnection most drivers report
 *     idle for a moment, before the printer's first answer.
 *   • A failure is believed only once it lasts too, because Bambu Lab reports a print the
 *     user cancelled as "failed" and gives the reason in a separate message.
 *   • A cancelled print is never an event.
 */
import { jobTone } from "./job-bar.js";

const IDLE_MS   = 20_000;    // idle for this long → the print is over, without a word
const FAIL_MS   = 5_000;     // failed for this long, and not cancelled → it failed
const REPEAT_MS = 60_000;    // the same file cannot finish twice within a minute
const STOP_MS   = 120_000;   // a failure this soon after a Stop sent from Studio is that Stop

/**
 * @returns {{
 *   feed: (key: string, job: object|null, o: { now: number, cancelled?: boolean }) => Array<{ type: "done"|"failed"|"problem", job: object }>,
 *   stopSent: (key: string, now: number) => void,
 *   forget: (key: string) => void,
 *   pending: () => boolean,
 * }}
 */
export function createPrintEvents() {
  const seen = new Map();   // key → { active, job, idleAt, failAt, problem, stopAt, last: { file, at } }

  function feed(key, job, { now, cancelled = false }) {
    if (!job) return [];
    let m = seen.get(key);
    if (!m) seen.set(key, m = { active: false, job: null, idleAt: 0, failAt: 0, problem: false, stopAt: 0, last: null });
    const out = [], tone = jobTone(job.state);

    if (job.isActive) {
      m.active = true; m.job = job; m.idleAt = m.failAt = 0;
      const problem = jobProblem(job);
      if (problem && !m.problem) out.push({ type: "problem", job });
      m.problem = problem;
      return out;
    }
    if (!m.active) return out;

    const over = () => { m.active = false; m.problem = false; m.idleAt = m.failAt = 0; };
    // The finished job often has no file name left: the running one had it.
    const ended = { ...job, filename: job.filename || m.job?.filename || null };

    if (job.isDone) {
      over();
      const file = ended.filename || "";
      if (!m.last || m.last.file !== file || now - m.last.at > REPEAT_MS) out.push({ type: "done", job: ended });
      m.last = { file, at: now };
    } else if (tone === "stop" || cancelled) {
      over();
    } else if (tone === "fail") {
      if (m.stopAt && now - m.stopAt < STOP_MS) over();
      else if (!m.failAt) m.failAt = now;
      else if (now - m.failAt >= FAIL_MS) { over(); out.push({ type: "failed", job: ended }); }
    } else {
      if (!m.idleAt) m.idleAt = now;
      else if (now - m.idleAt >= IDLE_MS) over();
    }
    return out;
  }

  return {
    feed,
    stopSent: (key, now) => { const m = seen.get(key); if (m) m.stopAt = now; },
    forget: key => { seen.delete(key); },
    // Something is waiting for its delay: feed again soon even if no data comes.
    pending: () => [...seen.values()].some(m => m.active && (m.failAt || m.idleAt)),
  };
}

/** The print is held up by something the user did not ask for. */
export function jobProblem(job) {
  if (!job?.isActive) return false;
  if (job.state === "attention") return true;
  if (!job.paused) return false;
  return !!job.error || (!!job.pauseReason && !/^(paused_user|m400_pause)/.test(job.pauseReason));
}
