import { signupFallback } from '../src/server/signup';

export const onRequest: PagesFunction = (context) => {
  const params = new URL(context.request.url).searchParams;
  const medium = params.get('utm_medium') || '';
  const paid = /^(?:paid(?:[_ -]?social)?|social[_ -]?paid|cpc|ppc|cpm|ads?)$/i.test(medium);
  if (['GET', 'HEAD'].includes(context.request.method) && (paid || (!medium && params.has('fbclid')))) {
    return signupFallback(context.request);
  }
  return context.next();
};
