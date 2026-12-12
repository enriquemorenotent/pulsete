// Compare the actual IRC payload when the server does not provide a label.
export const chatPayload = (body: string, action: boolean) => action ? `\u0001ACTION ${body}\u0001` : body;

// Keep /msg directed at its recipient. A literal leading slash must never
// turn text into a command when it is returned to the editor.
export const chatDraft = (target: string, body: string, action: boolean, local: boolean) => {
  if (action) return local ? `/me ${body}` : undefined;
  return local && !body.trimStart().startsWith('/') ? body : `/msg ${target} ${body}`;
};
