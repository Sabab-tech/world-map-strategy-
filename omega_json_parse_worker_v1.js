/* OMEGA JSON PARSE WORKER v1
 * Moves large JSON decoding/parsing off the UI thread.
 * Input messages: { id, text } or { id, bytes: ArrayBuffer }.
 */
"use strict";
(function (scope) {
  const decoder = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
  scope.onmessage = function (event) {
    const message = event && event.data || {};
    const id = message.id;
    try {
      const source = typeof message.text === "string"
        ? message.text
        : decoder && message.bytes instanceof ArrayBuffer
          ? decoder.decode(message.bytes)
          : null;
      if (source === null) throw new Error("OMEGA_JSON_WORKER_INPUT_INVALID");
      const value = JSON.parse(source);
      scope.postMessage({ id: id, value: value });
    } catch (error) {
      scope.postMessage({
        id: id,
        error: String(error && error.message || error || "OMEGA_JSON_PARSE_FAILED")
      });
    }
  };
})(self);
