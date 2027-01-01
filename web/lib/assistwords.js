'use strict';
// What the server answers when a question cannot go to the assistant (lib/assist.js). Apart from it, so that these sentences are translated like those of the pages.
module.exports = {
  none: 'Write your question first.',
  long: 'Your question is too long: 500 letters at most.',
  secret: 'Stop: this looks like recovery words or a private key. Never write them anywhere. We did not keep it.',
  many: 'That is a lot of questions. Wait a few minutes, or read the FAQ.',
  busy: 'Many people are asking at once. Try again in a moment.',
  down: 'The assistant cannot answer right now. Read the FAQ, or write to us.',
};
