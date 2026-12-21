// Local isolated XAMPP instance. Never read a remote host from the production configuration.
const path = require('node:path');
process.chdir(path.resolve(__dirname, '../server'));
require('../server/node_modules/dotenv').config();
Object.assign(process.env, {
  DB_HOST: '127.0.0.1',
  DB_USER: 'root',
  DB_PASSWORD: '',
  DB_NAME: 'tilmid_directory_local',
  DB_PORT: '3306',
  PORT: '5000',
  BIND_ADDRESS: '127.0.0.1',
  ALLOWED_ORIGINS: 'http://127.0.0.1:5173,http://localhost:5173',
});
if (process.argv.includes('--seed')) require('../server/seed');
else require('../server/index');
