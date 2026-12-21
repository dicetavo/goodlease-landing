const steps = ['dates', 'login', 'registration', 'code', 'profile', 'quote', 'identity', 'card', 'payment', 'confirmation', 'deposit'] as const;
const reasons = ['close', 'page_exit', 'idle', 'resume', 'invalid', 'unavailable', 'price_change', 'account',
  'bank', 'connection', 'declined', 'pending', 'cancel', 'accepted', 'awaiting_owner'] as const;
type Step = typeof steps[number];
type Reason = typeof reasons[number];
type Emit = (name: string, data: Record<string, unknown>) => unknown;

export const bookingEvents = new Set(['booking_step', 'booking_error', 'booking_interrupted', 'booking_abandoned', 'booking_result']);

export function bookingParameters(input: Record<string, unknown>) {
  if (!steps.includes(input.booking_step as Step) || typeof input.attempt_id !== 'string' || !/^[a-f0-9]{32}$/.test(input.attempt_id)) return;
  if (input.reason !== undefined && !reasons.includes(input.reason as Reason)) return;
  return { booking_step: input.booking_step, attempt_id: input.attempt_id, reason: input.reason };
}

// One ephemeral ID per attempt. A background tab, a bank challenge and an
// uncertain payment are not evidence of abandonment.
export function bookingFunnel(emit: Emit) {
  let step: Step | undefined;
  let attempt = '';
  let paused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = (name: string, reason?: Reason) => {
    if (!step || !attempt) return;
    try { emit(name, { booking_step: step, attempt_id: attempt, reason }); } catch { /* Optional. */ }
  };
  const interrupt = (reason: 'idle' | 'page_exit') => {
    if (!step || paused) return;
    paused = true;
    clearTimeout(timer);
    report('booking_interrupted', reason);
  };
  const activity = () => {
    if (!step) return;
    if (paused) report('booking_step', 'resume');
    paused = false;
    clearTimeout(timer);
    timer = setTimeout(() => interrupt('idle'), 30 * 60_000);
  };
  const end = (reason: 'close' | 'cancel' | 'declined' | 'unavailable' | 'accepted' | 'awaiting_owner' | 'pending') => {
    report(['accepted', 'awaiting_owner', 'pending'].includes(reason) ? 'booking_result' : 'booking_abandoned', reason);
    clearTimeout(timer);
    step = undefined;
    attempt = '';
    paused = false;
  };
  return {
    activity, interrupt, end,
    move(next: Step) {
      if (!step) {
        try { attempt = crypto.randomUUID().replaceAll('-', ''); } catch { attempt = ''; }
      }
      if (step === next) return activity();
      if (paused) activity();
      step = next;
      report('booking_step');
      activity();
    },
    error(reason: Reason) { report('booking_error', reason); },
  };
}
