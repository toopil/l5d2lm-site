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
        : form.dataset.limited === 'true'
          ? 'Votre demande a bien été enregistrée. Le statut de votre place est envoyé par e-mail.'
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

export function showCancellationForm(host, submit, returnLink) {
  host.innerHTML = `<section class="agenda-panel">
    <h2 tabindex="-1">Se désister</h2>
    <p>Confirmez votre désistement pour retirer votre demande ou libérer votre place.</p>
    <form><button type="submit" class="btn-primary">Confirmer mon désistement</button></form>
    <p role="status"></p><a href="${returnLink}">Revenir à l’agenda</a>
  </section>`;
  host.querySelector('h2').focus();
  const form = host.querySelector('form');
  const feedback = host.querySelector('[role="status"]');
  const button = form.querySelector('button');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    try {
      if (await submit()) {
        form.hidden = true;
        feedback.textContent = 'Votre désistement est enregistré.';
      } else {
        feedback.textContent = 'Ce lien de désistement est invalide.';
      }
    } catch {
      feedback.textContent = 'Le désistement n’a pas pu être confirmé. Réessayez.';
    } finally {
      button.disabled = false;
    }
  });
}
