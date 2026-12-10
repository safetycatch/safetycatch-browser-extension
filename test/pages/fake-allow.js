// SafetyCatch test page: asks for notification permission, as a fake "click Allow" page does.
document.getElementById('ask').addEventListener('click', () => {
  const answer = document.getElementById('answer');
  if (typeof Notification === 'undefined') {
    answer.textContent = 'no-notification-api';
    return;
  }
  answer.textContent = `asked:${Notification.permission}`;
  Notification.requestPermission().then(
    (result) => {
      answer.textContent = `answered:${result}`;
    },
    () => {
      answer.textContent = 'answered:error';
    },
  );
});
