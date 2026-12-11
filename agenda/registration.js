export function bindRegistrationForm(host, submitRegistration) {
  host.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.matches('[data-registration-form]')) return;
    event.preventDefault();
    const fieldset = form.querySelector('fieldset');
    const message = form.querySelector('[data-registration-feedback]');
    if (fieldset.disabled) return;
    const fields = new FormData(form);
    fieldset.disabled = true;
    message.textContent = 'Envoi en cours…';
    try {
      await submitRegistration({
        p_event_id: form.dataset.registrationForm,
        p_name: fields.get('name').trim(),
        p_email: fields.get('email').trim()
      });
      form.reset();
      fieldset.hidden = true;
      message.textContent = form.dataset.preregistration === 'true'
        ? 'Votre demande de préinscription a bien été enregistrée.'
        : 'Votre demande d’inscription a bien été enregistrée.';
    } catch (error) {
      message.textContent = ({
        PT409: 'Les inscriptions en ligne sont fermées pour cette activité.',
        PT429: 'Le formulaire est momentanément très sollicité. Réessayez dans un instant.',
        '22023': 'Vérifiez votre nom et votre adresse e-mail.'
      })[error.code] ?? 'La demande n’a pas pu être confirmée. Réessayez avec la même adresse e-mail.';
    } finally {
      fieldset.disabled = false;
    }
  });
}
