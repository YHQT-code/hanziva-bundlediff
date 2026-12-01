import { expectedDigest, sha256File } from './checksum.mjs';

const sampleFilename = 'bundlediff_windows_amd64.zip';
const sampleDigest = 'd1bb27550675f2543343ce0dac001de31f0b4e2fb845d17894d80f438aa4c9c0';

const form = document.querySelector('#verify-form');
const fileInput = document.querySelector('#download-file');
const checksumInput = document.querySelector('#expected-checksum');
const verifyButton = document.querySelector('#verify-button');
const sampleButton = document.querySelector('#fill-sample');
const status = document.querySelector('#verify-status');
const result = document.querySelector('#verify-result');
const heading = document.querySelector('#verify-heading');
const filename = document.querySelector('#verified-name');
const actualDigest = document.querySelector('#actual-digest');
const suppliedDigest = document.querySelector('#expected-digest');

let revision = 0;

function setStatus(message, state) {
  if (state) status.dataset.state = state;
  else delete status.dataset.state;
  status.textContent = message;
}

function resetVerification() {
  revision += 1;
  fileInput.removeAttribute('aria-invalid');
  checksumInput.removeAttribute('aria-invalid');
  result.hidden = true;
  delete result.dataset.state;
  for (const field of [heading, filename, actualDigest, suppliedDigest]) field.textContent = '';
  setStatus('');
}

function inputError(field, message) {
  field.setAttribute('aria-invalid', 'true');
  setStatus(message, 'error');
  field.focus();
}

fileInput.addEventListener('change', resetVerification);
checksumInput.addEventListener('input', resetVerification);
form.addEventListener('reset', resetVerification);

sampleButton?.addEventListener('click', () => {
  checksumInput.value = sampleDigest + '  ' + sampleFilename;
  resetVerification();
  setStatus('Sample checksum loaded. Choose ' + sampleFilename + ' to verify it.');
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (verifyButton.disabled) return;

  resetVerification();
  const attempt = revision;
  const file = fileInput.files[0];
  if (!file) {
    inputError(fileInput, 'Choose the file you want to verify.');
    return;
  }

  let expected;
  try {
    expected = expectedDigest(checksumInput.value, file.name);
  } catch (error) {
    inputError(checksumInput, error.message);
    return;
  }

  verifyButton.disabled = true;
  setStatus('Computing SHA-256…', 'busy');

  try {
    const actual = await sha256File(file);
    // An edit or form reset invalidates the result without starting a concurrent hash.
    if (attempt !== revision) return;

    const match = actual === expected;
    const state = match ? 'match' : 'mismatch';
    heading.textContent = match ? 'Checksum match' : 'Checksum mismatch';
    filename.textContent = file.name;
    actualDigest.textContent = actual;
    suppliedDigest.textContent = expected;
    result.dataset.state = state;
    result.hidden = false;
    setStatus(
      match ? 'The computed SHA-256 matches the expected checksum.' :
        'The computed SHA-256 differs from the expected checksum.',
      state,
    );
  } catch (error) {
    if (attempt === revision) {
      inputError(fileInput, error instanceof Error && error.message
        ? error.message : 'The selected file could not be checked.');
    }
  } finally {
    verifyButton.disabled = false;
  }
});
