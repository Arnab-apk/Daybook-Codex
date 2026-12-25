const form = document.querySelector('#booking');
const status = document.querySelector('#status');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  let first = null;
  for (const input of form.querySelectorAll('input[aria-describedby]')) {
    const ok = input.checkValidity();
    input.setAttribute('aria-invalid', String(!ok));
    document.getElementById(input.getAttribute('aria-describedby')).textContent = ok ? '' : input.validationMessage;
    if (!ok) first ??= input;
  }
  if (first) return first.focus();
  status.textContent = `Booked. See you at lunch, ${form.elements.name.value}.`;
  form.reset();
});
