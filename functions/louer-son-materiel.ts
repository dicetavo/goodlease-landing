import { discoveryFallback } from '../src/server/discovery';

export const onRequest: PagesFunction = (context) => {
  const params = new URL(context.request.url).searchParams;
  const medium = params.get('utm_medium') || '';
  const paid = /^(?:paid(?:[_ -]?social)?|social[_ -]?paid|cpc|ppc|cpm|ads?)$/i.test(medium);
  if (['GET', 'HEAD'].includes(context.request.method) && (paid || (!medium && params.has('fbclid')))) {
    return discoveryFallback(context.request);
  }
  return context.next();
};
