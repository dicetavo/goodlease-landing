import { discoveryFallback } from '../src/server/discovery';

export const onRequestGet: PagesFunction = ({ request }) => discoveryFallback(request);
export const onRequestHead = onRequestGet;
