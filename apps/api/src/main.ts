import { createApp } from './app';
import { config } from './config';

createApp().then(async (app) => {
  await app.listen(config.port);
  console.log(`TrendzOne API listening on port ${config.port}`);
});
