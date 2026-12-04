import { createClient } from '../index.js';
const relay = document.querySelector('#relay');
const result = document.querySelector('#results');
document.querySelector('#read').onclick = async () => {
  const client = createClient({ relays: [relay.value] });
  try {
    const events = await client.query({ kinds: [1], limit: 10 });
    result.textContent = events.map(event => event.content).join('\n\n');
  } catch (error) {
    result.textContent = String(error);
  } finally {
    await client.close();
  }
};
