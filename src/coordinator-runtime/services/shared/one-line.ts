// A person's text, such as a name, quoted on one line, so that what a service writes around it in an event cannot be faked by it.

/** `value` as JSON on one line: JSON escapes \n and \r, not the other line breaks, so a person's text cannot start a line of its own. */
export const oneLine = (value: unknown): string => JSON.stringify(value).replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
