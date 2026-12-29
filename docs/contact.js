const copyButton = document.querySelector('.contact button');
const email = document.querySelector('.contact .email');
const statusText = document.querySelector('.contact [role=status]');
let resetTimer;

copyButton.hidden = false;
copyButton.addEventListener('click', async () => {
  clearTimeout(resetTimer);
  try {
    await navigator.clipboard.writeText(email.textContent);
    statusText.textContent = copyButton.dataset.done;
  } catch {
    const selection = window.getSelection();
    selection.selectAllChildren(email);
    statusText.textContent = /Mac/.test(navigator.platform) ? '⌘ + C' : 'Ctrl + C';
  }
  resetTimer = setTimeout(() => { statusText.textContent = ''; }, 2500);
});
