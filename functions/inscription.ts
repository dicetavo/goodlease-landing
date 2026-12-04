import { signupFallback } from '../src/server/signup';

export const onRequestGet: PagesFunction = ({ request }) => signupFallback(request);
export const onRequestHead = onRequestGet;
