/**
 * An API error that did not come through axios — the streaming Q&A endpoints read with fetch. Carries
 * the API's own code and (Vietnamese) message from the error envelope or the stream's `error` event;
 * `status` is the HTTP status when the request was refused before streaming. `getErrorMessage` shows it.
 */
export class ApiStreamError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiStreamError';
  }
}
