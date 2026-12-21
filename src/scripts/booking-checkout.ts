import type { Stripe, StripeCardElement, PaymentIntentResult } from '@stripe/stripe-js';
import { bookingFunnel } from './booking-funnel.ts';
import { trackEvent } from './marketing-consent.ts';
import { latestAdultBirthDate, missingRentalProfileFields, ProfileCompletionRequired } from './rental-profile.ts';

type Client = { id: number; username?: string; needsUsername?: boolean; birthDate?: string };
type Listing = { id: number | string; title: string; clientId?: number; quantity?: number; isDemo?: boolean };
type Quote = {
  rentCents: number; feeCents: number; totalCents: number; depositCents: number;
  manualAcceptance: boolean; publishableKey: string;
};
type Dependencies = {
  api(path: string, options?: RequestInit): Promise<any>;
  signedIn(): boolean;
  profile(): Promise<Client>;
  login(): void;
  username(): void;
  reservations(): void;
  money(value: number): string;
};

export class BookingError extends Error {
  code: string;
  constructor(code: string) { super('Réservation indisponible'); this.code = code; }
}

const positiveId = (id: number) => Number.isSafeInteger(id) && id > 0;
const validKey = (key: unknown): key is string => typeof key === 'string' && /^pk_(test|live)_[a-zA-Z0-9]+$/.test(key);
const secret = (value: unknown): value is string => typeof value === 'string' && /^pi_\w+_secret_\w+$/.test(value);
export function validQuote(value: any): value is Quote {
  return !!value && validKey(value.publishableKey) && typeof value.manualAcceptance === 'boolean'
    && [value.rentCents, value.feeCents, value.totalCents, value.depositCents].every(n => Number.isSafeInteger(n) && n >= 0)
    && value.rentCents > 0 && value.rentCents + value.feeCents === value.totalCents;
}

export function identityLink(raw: unknown) {
  try {
    const url = new URL(String(raw));
    if (url.origin === 'https://verify.stripe.com' && !url.username && !url.password) return url.href;
  } catch { /* Missing or malformed session URL. */ }
}

export function mountBookingCheckout(deps: Dependencies) {
  const dialog = document.querySelector<HTMLDialogElement>('#booking-dialog')!;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>('#booking-' + id)!;
  const form = el<HTMLFormElement>('form');
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const dates = el<HTMLFieldSetElement>('dates');
  const birth = input('birthDate');
  const terms = input('terms');
  const submit = el<HTMLButtonElement>('submit');
  const back = el<HTMLButtonElement>('back');
  const identity = el<HTMLAnchorElement>('identity');
  const notice = el('notice');
  const summary = el('summary');
  const funnel = bookingFunnel(trackEvent);
  const euros = (cents: number) => deps.money(cents / 100);
  const post = (path: string, data: object) => deps.api('bookings/' + path, { method: 'POST', body: JSON.stringify(data) });
  let listing: Listing | undefined;
  let quote: Quote | undefined;
  let quotedSelection: ReturnType<typeof selection> | undefined;
  let clientId: number | undefined;
  let tx: number | undefined;
  let renewal: { transactionId: number; expectedDepositCents: number } | undefined;
  let stripe: Stripe | null = null;
  let card: StripeCardElement | undefined;
  let complete = false;
  let busy = false;
  let waitingLogin = false;
  let bankFailure = '';
  let mode: 'dates' | 'profile' | 'identity' | 'pay' | 'verify' | 'cancel' | 'renew' | 'done' = 'dates';

  function message(text = '', error = false) {
    notice.textContent = text;
    notice.classList.toggle('is-error', error);
  }
  function destroyCard() {
    card?.destroy();
    card = undefined;
    complete = false;
    terms.disabled = true;
    terms.checked = false;
    el('payment').hidden = true;
  }
  function screen(next: typeof mode, title: string, button: string) {
    mode = next;
    el('heading').textContent = title;
    submit.textContent = button;
    dates.hidden = dates.disabled = next !== 'dates';
    el('profile').hidden = birth.disabled = next !== 'profile';
    identity.hidden = true;
    identity.removeAttribute('href');
    back.hidden = !['pay', 'identity', 'profile', 'verify'].includes(next) || !!renewal;
    back.textContent = next === 'verify' ? 'Abandonner la tentative' : 'Modifier mes dates';
    summary.hidden = !['pay', 'renew'].includes(next);
    if (next !== 'pay' && next !== 'renew') destroyCard();
    message();
    dialog.scrollTop = 0;
    el('heading').focus({ preventScroll: true });
  }
  function editDates() {
    quote = undefined;
    clientId = undefined;
    waitingLogin = false;
    screen('dates', 'Choisissez vos dates', 'Vérifier les disponibilités');
    funnel.move('dates');
  }
  function done(title: string, detail: string, outcome: Parameters<typeof funnel.end>[0]) {
    funnel.end(outcome);
    tx = undefined;
    screen('done', title, 'Voir mes locations');
    message(detail);
  }
  function review() {
    screen('verify', 'Vérification en cours', 'Vérifier le statut');
    message('Ne payez pas une deuxième fois. Vérifiez le statut ici ou retrouvez la demande dans Mes locations.');
  }
  function requestLogin(username = false) {
    waitingLogin = true;
    funnel.move(username ? 'profile' : 'login');
    if (username) deps.username(); else deps.login();
  }
  async function loadStripe(key: string) {
    if (!validKey(key)) throw new BookingError('PAYMENT_UNAVAILABLE');
    const sdk = await import('@stripe/stripe-js/pure');
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      stripe = await Promise.race([
        sdk.loadStripe(key, { locale: 'fr' }),
        new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 20000); }),
      ]);
    } finally { clearTimeout(timeout); }
    if (!stripe) throw new BookingError('PAYMENT_UNAVAILABLE');
    return stripe;
  }
  async function showCard(key: string, button: string) {
    const sdk = await loadStripe(key);
    screen(renewal ? 'renew' : 'pay', renewal ? 'Renouveler la caution' : 'Récapitulatif', button);
    el('payment').hidden = false;
    terms.disabled = false;
    el('terms').innerHTML = renewal
      ? 'J’autorise cette nouvelle empreinte bancaire pour la caution de ma location.'
      : 'J’accepte les <a href="/cgs/" target="_blank" rel="noopener">CGS</a> et les <a href="/cgs/#annulation" target="_blank" rel="noopener">conditions d’annulation</a>. J’autorise Stripe à conserver la carte pour cette location et sa caution éventuelle.';
    card = sdk.elements().create('card', { style: { base: { fontSize: '16px', color: '#101828' } } });
    card.on('change', event => {
      complete = event.complete;
      message(event.error ? 'Vérifiez les informations de la carte.' : '', !!event.error);
      funnel.activity();
    });
    card.on('loaderror', () => message('Le formulaire Stripe est indisponible. Réessayez plus tard.', true));
    card.mount(el('card'));
    if (!renewal) funnel.move('card');
  }
  function selection() {
    return { leaseId: Number(listing!.id), startDate: input('from').value,
      endDate: input('to').value, requestedQuantity: Number(input('quantity').value) };
  }
  async function check() {
    if (!deps.signedIn()) return requestLogin();
    const profile = await deps.profile();
    if (clientId && clientId !== profile.id) throw new BookingError('ACCOUNT');
    clientId = profile.id;
    if (listing?.clientId === profile.id) throw new BookingError('OWN');
    const missing = missingRentalProfileFields('BOOK', profile, latestAdultBirthDate());
    if (missing.includes('username')) return requestLogin(true);
    if (missing.includes('birthDate')) {
      if (mode !== 'profile') {
        funnel.move('profile');
        screen('profile', 'Complétez votre profil', 'Enregistrer et continuer');
        birth.max = latestAdultBirthDate();
        return;
      }
      await deps.api('client/' + clientId, { method: 'PUT', signal: AbortSignal.timeout(30000), body: JSON.stringify({ birthDate: birth.value }) });
      birth.value = '';
    }
    funnel.move('quote');
    const request = selection();
    const result = await post('web/quote', request);
    if (!validQuote(result)) throw new BookingError('PAYMENT_UNAVAILABLE');
    quotedSelection = request;
    quote = result;
    funnel.move('identity');
    const verification = await deps.api('client/me/identity-verification', { method: 'POST' });
    if (verification?.required !== false) {
      screen('identity', 'Vérification d’identité', 'Vérifier mon statut');
      const link = identityLink(verification?.verificationUrl);
      if (link) {
        identity.href = link;
        identity.hidden = false;
      }
      message(link ? 'Terminez la vérification dans le nouvel onglet puis revenez ici.' :
        'Votre identité reste à vérifier. Réessayez dans quelques instants.');
      return;
    }
    const days = 1 + (Date.parse(request.endDate) - Date.parse(request.startDate)) / 86400000;
    const date = (d: string) => d.split('-').reverse().join('/');
    summary.innerHTML = `<p>${date(request.startDate)} – ${date(request.endDate)}</p>
      <div><span>${days} jour${days > 1 ? 's' : ''} × ${request.requestedQuantity} unité${request.requestedQuantity > 1 ? 's' : ''}</span><strong>${euros(quote.rentCents)}</strong></div>
      <div><span>Frais de service</span><strong>${euros(quote.feeCents)}</strong></div>
      <div class="total"><span>Total location</span><strong>${euros(quote.totalCents)}</strong></div>
      <small>${quote.manualAcceptance ? 'Montant préautorisé, débité si le loueur accepte.' : 'Paiement immédiat de la location.'}</small>
      <hr><div><span>Caution hors total</span><strong>${euros(quote.depositCents)}</strong></div>
      ${quote.depositCents ? '<small>Empreinte bancaire distincte. La banque peut demander une seconde validation. En cas d’expiration, vous pourrez la renouveler dans Mes locations.</small>' : ''}`;
    await showCard(quote.publishableKey, (quote.manualAcceptance ? 'Autoriser ' : 'Payer ') + euros(quote.totalCents));
  }

  // A modal <dialog> makes Stripe's separate 3DS iframe inert. Keep the form mounted
  // outside the top layer for the duration of the bank challenge.
  async function challenge<T>(run: () => Promise<T>) {
    dialog.close();
    dialog.classList.add('bank-active');
    dialog.show();
    try { return await run(); }
    finally {
      dialog.close();
      dialog.classList.remove('bank-active');
      dialog.showModal();
    }
  }
  function resolved(status: string) {
    if (status === 'PENDING_ACCEPTANCE') {
      done('Demande envoyée', 'Le loueur doit encore accepter. Le loyer est préautorisé.', 'awaiting_owner');
    } else if (status === 'BOOKED') {
      done('Réservation confirmée', 'Retrouvez votre réservation dans Mes locations.', 'accepted');
    } else return false;
    return true;
  }
  async function abandon() {
    screen('cancel', 'Annulation en cours', 'Vérifier l’annulation');
    const result = await post('abandon', { transactionId: tx });
    if (result?.transactionId !== tx) throw new BookingError('UNKNOWN');
    if (resolved(result.status)) return;
    if (result.status === 'ABANDONED') {
      done('Tentative annulée', bankFailure || 'Vous pouvez recommencer depuis l’annonce.', bankFailure ? 'declined' : 'cancel');
    } else {
      message('Le statut bancaire reste à vérifier. Ne relancez pas de paiement.');
    }
  }
  async function confirm() {
    let recheckOnly = false;
    for (let count = 0; count < 3; count++) {
      funnel.move('confirmation');
      const result = await post('confirm', { transactionId: tx });
      if (result?.transactionId !== tx) throw new BookingError('UNKNOWN');
      if (resolved(result.status)) return;
      if (result.status === 'IDENTITY_REQUIRED') {
        funnel.move('identity');
        review();
        const link = identityLink(result.identityVerificationUrl);
        if (link) { identity.href = link; identity.hidden = false; }
        message('Vérifiez votre identité puis revenez ici pour finaliser la demande.');
        return;
      }
      if (result.status === 'PAYMENT_PROCESSING') return review();
      if (result.status === 'DEPOSIT_PROCESSING') { funnel.move('deposit'); return review(); }
      if (result.status !== 'DEPOSIT_REQUIRES_ACTION' || !secret(result.depositClientSecret)) {
        if (['ACCOUNT_UNAVAILABLE', 'SLOT_UNAVAILABLE', 'IDENTITY_EXPIRED'].includes(result.status)) {
          return done('Réservation indisponible', 'Vérifiez le suivi bancaire dans Mes locations.', 'unavailable');
        }
        throw new BookingError('UNKNOWN');
      }
      funnel.move('deposit');
      if (recheckOnly) return review();
      message('Validez la caution auprès de votre banque.');
      const sdk = stripe || await loadStripe(result.publishableKey);
      const response = await challenge(() => sdk.handleNextAction({ clientSecret: result.depositClientSecret })).catch(() => null);
      if (!response || response.error) {
        // A failed 3DS challenge may surface as an SDK error. Ask the server for
        // the authoritative outcome once, without launching another challenge.
        funnel.error('bank');
        recheckOnly = true;
      }
    }
    review();
  }
  async function pay() {
    if (!terms.checked || !complete || !card || !stripe || !quote || !quotedSelection) {
      funnel.error('invalid');
      return message('Complétez votre carte et acceptez les conditions.', true);
    }
    if (!deps.signedIn()) return requestLogin();
    const paymentCard = card;
    funnel.move('payment');
    const prepared = await post('web/prepare', { ...quotedSelection, expectedTotalCents: quote.totalCents,
      expectedDepositCents: quote.depositCents, manualAcceptance: quote.manualAcceptance });
    if (!positiveId(prepared?.transactionId)) throw new BookingError('UNKNOWN');
    tx = prepared.transactionId;
    if (!secret(prepared.clientSecret)) { funnel.error('connection'); return abandon(); }
    const response = await challenge(() => stripe!.confirmCardPayment(prepared.clientSecret, { payment_method: { card: paymentCard } }));
    if (response.error) {
      funnel.error('bank');
      if (['card_error', 'validation_error'].includes(response.error.type)) {
        bankFailure = 'Votre carte n’a pas été validée. Vérifiez vos informations avant de recommencer.';
        return abandon();
      }
      return review();
    }
    await confirm();
  }

  async function renew(prepare: boolean) {
    const result = await post('web/deposit', { ...renewal, prepare });
    if (result?.status === 'AUTHORIZED') return done('Caution autorisée', 'L’empreinte bancaire est active.', 'accepted');
    if (!prepare || !secret(result?.clientSecret) || !validKey(result.publishableKey)) {
      return done('Caution à vérifier', 'Consultez Mes locations avant toute nouvelle tentative.', 'pending');
    }
    if (result.status === 'requires_payment_method') {
      summary.textContent = 'Empreinte bancaire de ' + euros(renewal!.expectedDepositCents) + ' hors loyer.';
      await showCard(result.publishableKey, 'Autoriser la caution');
      const clientSecret = result.clientSecret;
      confirmRenewal = () => stripe!.confirmCardPayment(clientSecret, { payment_method: { card: card! } });
    } else if (result.status === 'requires_action') {
      const sdk = await loadStripe(result.publishableKey);
      const response = await challenge(() => sdk.handleNextAction({ clientSecret: result.clientSecret }));
      if (response.error) return done('Caution à vérifier', 'La banque n’a pas confirmé le renouvellement. Retrouvez le suivi dans Mes locations.', 'pending');
      await renew(false);
    } else throw new BookingError('UNKNOWN');
  }
  let confirmRenewal: (() => Promise<PaymentIntentResult>) | undefined;

  async function run(task: () => Promise<void>) {
    if (busy) return;
    busy = submit.disabled = back.disabled = true;
    dates.disabled = true;
    dialog.dataset.busy = 'true';
    dialog.querySelector<HTMLButtonElement>('[data-close]')!.disabled = true;
    message('Vérification en cours…');
    try { await task(); }
    catch (error) {
      const code = error instanceof BookingError ? error.code : 'UNKNOWN';
      if (!deps.signedIn() && !renewal) {
        requestLogin();
        message('Votre session a expiré. Reconnectez-vous pour continuer.');
      } else if (renewal) {
        done('Caution à vérifier', 'Vérifiez le statut dans Mes locations avant de réessayer.', 'pending');
      } else if (tx) {
        if (code === 'DEPOSIT_FAILED') {
          funnel.move('deposit');
          bankFailure = 'La caution n’a pas pu être autorisée. Vérifiez le plafond de votre carte avant de recommencer.';
          funnel.error('declined');
          try { await abandon(); } catch { message('Annulation à vérifier. Réessayez dans quelques instants.'); }
        } else {
          funnel.error('connection');
          if (mode === 'cancel') message('Annulation à vérifier. Réessayez dans quelques instants.');
          else review();
        }
      } else if (error instanceof ProfileCompletionRequired) {
        if (error.fields.includes('username')) requestLogin(true);
        else { screen('profile', 'Complétez votre profil', 'Enregistrer et continuer'); funnel.move('profile'); }
      } else {
        const messages: Record<string, string> = {
          PRICE_CHANGED: 'Le montant ou les conditions ont changé. Vérifiez le nouveau devis.',
          PERIOD_UNSUPPORTED: 'La réservation en ligne est disponible pour les locations à la journée.',
          SLOT_UNAVAILABLE: 'Dates ou quantité indisponibles. Essayez une autre période.',
          OWN: 'Vous ne pouvez pas louer votre propre matériel.',
          HOST_ONBOARDING_REQUIRED: 'Le loueur n’a pas encore activé les paiements. Aucun débit.',
          PREVIOUS_BOOKING_PENDING: 'Une autre demande est en cours de vérification. Consultez Mes locations.',
          IDENTITY_VERIFICATION_REQUIRED: 'Vérifiez votre identité avant de continuer.',
          ACCOUNT: 'Le compte a changé. Vérifiez votre sélection.',
        };
        funnel.error(code === 'PRICE_CHANGED' ? 'price_change' : messages[code] ? 'unavailable' : 'connection');
        editDates();
        message(messages[code] || 'Service indisponible. Aucun paiement lancé. Réessayez dans quelques instants.', true);
      }
    } finally {
      busy = submit.disabled = back.disabled = false;
      dates.disabled = mode !== 'dates';
      delete dialog.dataset.busy;
      dialog.querySelector<HTMLButtonElement>('[data-close]')!.disabled = false;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (mode === 'done') { dialog.close(); deps.reservations(); return; }
    void run(async () => {
      if (mode === 'pay') return pay();
      if (mode === 'verify') return confirm();
      if (mode === 'cancel') return abandon();
      if (mode === 'renew') {
        if (!terms.checked || !complete || !confirmRenewal) return message('Complétez votre carte avant de continuer.', true);
        const response = await challenge(confirmRenewal);
        if (response.error) return done('Caution à vérifier', 'La banque n’a pas confirmé le renouvellement. Retrouvez le suivi dans Mes locations.', 'pending');
        return renew(false);
      }
      await check();
    });
  });
  input('from').addEventListener('change', () => {
    input('to').min = input('from').value;
    if (input('to').value < input('from').value) input('to').value = input('from').value;
  });
  back.addEventListener('click', () => {
    if (busy) return;
    if (tx) void run(abandon);
    else editDates();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    funnel.end(tx ? 'pending' : 'close');
    waitingLogin = false;
    bankFailure = '';
    destroyCard();
    stripe = null;
    quote = listing = renewal = tx = clientId = confirmRenewal = undefined;
    form.reset();
  });
  form.addEventListener('invalid', () => funnel.error('invalid'), true);
  form.addEventListener('input', funnel.activity);
  window.addEventListener('pagehide', () => funnel.interrupt('page_exit'));
  window.addEventListener('pageshow', funnel.activity);
  return {
    start(item: Listing) {
      if (dialog.open || item.isDemo || !positiveId(Number(item.id))) return;
      listing = item;
      el('item').textContent = item.title;
      input('quantity').max = String(item.quantity || 1);
      const min = new Date().toISOString().slice(0, 10);
      input('from').min = input('to').min = min;
      dialog.showModal();
      editDates();
    },
    authStep(step: 'registration' | 'code' | 'profile') {
      if (waitingLogin && dialog.open) funnel.move(step);
    },
    authenticated() {
      if (!waitingLogin || !dialog.open) return;
      waitingLogin = false;
      if (tx) {
        if (mode === 'cancel') message('Vérifiez l’annulation de la tentative.');
        else review();
      } else {
        destroyCard();
        void run(check);
      }
    },
    loginClosed() {
      if (!waitingLogin || !dialog.open) return;
      funnel.error('account');
      waitingLogin = false;
      message('Connectez-vous pour vérifier les disponibilités.', true);
    },
    resume(id: number, title: string, cents?: number) {
      if (dialog.open || !positiveId(id)) return;
      el('item').textContent = title;
      dialog.showModal();
      if (cents && positiveId(cents)) {
        renewal = { transactionId: id, expectedDepositCents: cents };
        screen('verify', 'Vérifier la caution', 'Vérification…');
        void run(() => renew(true));
      } else {
        tx = id;
        review();
      }
    },
  };
}
