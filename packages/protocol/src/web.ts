/**
 * The protocol without its checks. The checks need zod, and zod makes code from strings, which the web page forbids.
 * The web app uses this in place of the whole protocol. Types still come from the whole protocol.
 */
export * from './layout.ts';
export * from './model.ts';
export * from './names.ts';
