// `?worker&url` makes Vite bundle pcm-worklet.ts (and the ./pcm helpers it imports) into its own
// JS file and hand back that file's URL: it is transpiled and hashed in `vite build`, and served
// as a module by the dev server. A plain `new URL('./pcm-worklet.ts', import.meta.url)` would ship
// the untranspiled .ts file in production, so it is not used.
// @ts-ignore -- typed by vite/client when the app includes it; harmless if it does not.
import workletUrl from "./pcm-worklet.ts?worker&url";

export const PCM_WORKLET_URL: string = workletUrl as string;
