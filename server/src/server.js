'use strict';
const config = require('./config');

if (config.paymentMode === 'simulate' && process.env.NODE_ENV === 'production') {
  console.error('Refusing to start: PAYMENT_MODE=simulate must not be used in production.');
  process.exit(1);
}

const { connect } = require('./db');
const app = require('./app');

connect()
  .then(() => {
    app.listen(config.port, () => {
      console.log(`Sospiri server running at http://localhost:${config.port} (payments: ${config.paymentMode})`);
    });
  })
  .catch((err) => {
    console.error('Could not connect to MongoDB:', err.message);
    console.error('Check MONGODB_URI in server/.env and that your IP is allowed in Atlas > Network Access.');
    process.exit(1);
  });
