import { createDatabase } from './database.js';
import { seedPilotData } from './seed.js';

const db = createDatabase();
seedPilotData(db);
console.log('Pilot veri tabanı başarıyla hazırlandı ve örnek kayıtlar eklendi.');
db.close();
