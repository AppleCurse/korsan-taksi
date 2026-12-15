import fs from 'node:fs';
import path from 'node:path';
import { DOCUMENT_TYPES } from '../../shared/contracts.js';
import { runImmediateTransaction, type SQLiteDB } from './database.js';
import { createId, hashPassword, maskIban, sha256 } from '../services/security.js';

export interface AdminBootstrapResult {
  created: boolean;
  reason: 'CREATED' | 'MISSING_ENV' | 'ADMIN_ALREADY_EXISTS' | 'CONFLICT_WITH_EXISTING_USER';
  adminId?: string;
}

export function bootstrapAdminFromEnv(db: SQLiteDB): AdminBootstrapResult {
  const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  const fullName = process.env.ADMIN_BOOTSTRAP_NAME?.trim() || 'ROTA Sistem Yöneticisi';
  const phone = process.env.ADMIN_BOOTSTRAP_PHONE?.trim();

  if (!email || !password || password.length < 8 || !phone || !/^\+[1-9]\d{7,14}$/.test(phone)) {
    return { created: false, reason: 'MISSING_ENV' };
  }

  return runImmediateTransaction(db, () => {
    const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1").get() as
      | { id: string }
      | undefined;
    if (existingAdmin) {
      return { created: false, reason: 'ADMIN_ALREADY_EXISTS' as const, adminId: existingAdmin.id };
    }

    const conflictUser = db
      .prepare('SELECT id, role FROM users WHERE email = ? OR phone = ? LIMIT 1')
      .get(email, phone) as { id: string; role: string } | undefined;
    if (conflictUser) {
      return { created: false, reason: 'CONFLICT_WITH_EXISTING_USER' as const };
    }

    const adminId = createId('usr_adm');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (
         id, role, full_name, email, phone, password_hash,
         email_verified, phone_verified, status, rating_avg, rating_count,
         kvkk_consent_at, created_at, updated_at
       ) VALUES (?, 'ADMIN', ?, ?, ?, ?, 1, 1, 'ACTIVE', 5.0, 0, ?, ?, ?)`
    ).run(adminId, fullName, email, phone, hashPassword(password), now, now, now);

    db.prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, metadata_json, ip_address, created_at)
       VALUES (?, ?, 'ADMIN', 'ADMIN_BOOTSTRAPPED', 'USER', ?, ?, '127.0.0.1', ?)`
    ).run(createId('aud'), adminId, adminId, JSON.stringify({ email }), now);

    return { created: true, reason: 'CREATED' as const, adminId };
  });
}

export function seedPilotData(db: SQLiteDB, uploadDir?: string): void {
  const existingAdmin = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get('operasyon@ulasimagi.test');
  if (existingAdmin) {
    return;
  }

  const resolvedUploadDir = uploadDir ?? path.resolve(process.cwd(), 'uploads');
  fs.mkdirSync(resolvedUploadDir, { recursive: true });

  // Create a valid minimal PDF buffer (%PDF-1.4 ...) for seeded compliance documents
  const validPdfBuffer = Buffer.from(
    '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
    'utf-8'
  );
  const pdfHash = sha256(validPdfBuffer);

  const now = new Date();
  const nowIso = now.toISOString();
  const oneYearAheadIso = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const fortyFiveMinsAheadIso = new Date(now.getTime() + 45 * 60 * 1000).toISOString();
  const twoHoursAgoIso = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const oneHourAgoIso = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

  const adminId = 'usr_admin_pilot01';
  const passenger1Id = 'usr_pass_elif01';
  const passenger2Id = 'usr_pass_mert02';
  const driver1Id = 'usr_drv_ahmet01';
  const driver2Id = 'usr_drv_zeynep02';
  const driver3Id = 'usr_drv_can03';

  runImmediateTransaction(db, () => {
    const insertUser = db.prepare(
      `INSERT INTO users
        (id, role, full_name, email, phone, password_hash, email_verified, phone_verified,
         status, rating_avg, rating_count, kvkk_consent_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, 'ACTIVE', ?, ?, ?, ?, ?)`
    );

    insertUser.run(
      adminId,
      'ADMIN',
      'Deniz Korkmaz (Operasyon)',
      'operasyon@ulasimagi.test',
      '+905301000001',
      hashPassword('Admin1234!'),
      5.0,
      0,
      nowIso,
      nowIso,
      nowIso
    );

    insertUser.run(
      passenger1Id,
      'PASSENGER',
      'Elif Yılmaz',
      'elif.yilmaz@yolcu.test',
      '+905321112233',
      hashPassword('Yolcu1234!'),
      4.95,
      12,
      nowIso,
      nowIso,
      nowIso
    );

    insertUser.run(
      passenger2Id,
      'PASSENGER',
      'Mert Kaya',
      'mert.kaya@yolcu.test',
      '+905334445566',
      hashPassword('Yolcu1234!'),
      4.8,
      6,
      nowIso,
      nowIso,
      nowIso
    );

    insertUser.run(
      driver1Id,
      'DRIVER',
      'Ahmet Demir',
      'ahmet.demir@surucu.test',
      '+905357778899',
      hashPassword('Surucu1234!'),
      4.92,
      48,
      nowIso,
      nowIso,
      nowIso
    );

    insertUser.run(
      driver2Id,
      'DRIVER',
      'Zeynep Arslan',
      'zeynep.arslan@surucu.test',
      '+905368889900',
      hashPassword('Surucu1234!'),
      4.98,
      64,
      nowIso,
      nowIso,
      nowIso
    );

    insertUser.run(
      driver3Id,
      'DRIVER',
      'Can Öztürk',
      'can.ozturk@surucu.test',
      '+905379990011',
      hashPassword('Surucu1234!'),
      5.0,
      0,
      nowIso,
      nowIso,
      nowIso
    );

    // Driver profiles
    const insertProfile = db.prepare(
      `INSERT INTO driver_profiles
        (user_id, is_online, current_region, approval_status, compliance_notes,
         total_completed_trips, cancellation_count, sub_merchant_key, payout_iban, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
    );

    insertProfile.run(
      driver1Id,
      1,
      'Kadıköy / Moda',
      'APPROVED',
      'D2 ve Belediye Yol Belgesi doğrulandı',
      48,
      'subm_ahmet01',
      'TR440006200011100006677881',
      nowIso
    );
    insertProfile.run(
      driver2Id,
      1,
      'Beşiktaş / Levent',
      'APPROVED',
      'Tüm yasal belgeler eksiksiz onaylandı',
      64,
      'subm_zeynep02',
      'TR550006400022200009988772',
      nowIso
    );
    insertProfile.run(
      driver3Id,
      0,
      'Şişli / Mecidiyeköy',
      'PENDING',
      'Belge inceleme sırasında bekliyor',
      0,
      'subm_can03',
      'TR660001500033300004455663',
      nowIso
    );

    // Vehicles
    const insertVehicle = db.prepare(
      `INSERT INTO vehicles
        (id, driver_id, brand, model, year, plate_number, color, category,
         seat_capacity, luggage_capacity, features_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertVehicle.run(
      createId('veh'),
      driver1Id,
      'Mercedes-Benz',
      'Vito Tourer Select',
      2024,
      '34 ULA 401',
      'Siyah',
      'VIP_MINIVAN',
      7,
      6,
      JSON.stringify(['Çocuk Koltuğu', 'Geniş Bagaj', 'Ücretsiz Wi-Fi / Şarj', 'Yabancı Dil Bilen Sürücü']),
      nowIso,
      nowIso
    );

    insertVehicle.run(
      createId('veh'),
      driver2Id,
      'Toyota',
      'Corolla Hybrid Passion',
      2025,
      '34 ULA 205',
      'İnci Beyaz',
      'KONFOR',
      4,
      3,
      JSON.stringify(['Ücretsiz Wi-Fi / Şarj', 'Evcil Hayvan Uyumu']),
      nowIso,
      nowIso
    );

    insertVehicle.run(
      createId('veh'),
      driver3Id,
      'Renault',
      'Megane Sedan Touch',
      2023,
      '34 ULA 778',
      'Gümüş Gri',
      'STANDART',
      4,
      3,
      JSON.stringify(['Geniş Bagaj']),
      nowIso,
      nowIso
    );

    // Seed documents for Drivers 1 & 2 (APPROVED) and Driver 3 (PENDING)
    const insertDoc = db.prepare(
      `INSERT INTO driver_documents
        (id, driver_id, doc_type, original_name, stored_filename, mime_type, size_bytes,
         sha256_hash, status, expires_at, reviewed_by, reviewed_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'application/pdf', ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const drvId of [driver1Id, driver2Id, driver3Id]) {
      const isApproved = drvId !== driver3Id;
      for (const docType of DOCUMENT_TYPES) {
        const storedFile = `seed_${drvId}_${docType.toLowerCase()}.pdf`;
        const fullFile = path.join(resolvedUploadDir, storedFile);
        if (!fs.existsSync(fullFile)) {
          fs.writeFileSync(fullFile, validPdfBuffer, { mode: 0o600 });
        }
        insertDoc.run(
          createId('doc'),
          drvId,
          docType,
          `${docType.toLowerCase()}_belgesi.pdf`,
          storedFile,
          validPdfBuffer.length,
          pdfHash,
          isApproved ? 'APPROVED' : 'PENDING',
          oneYearAheadIso,
          isApproved ? adminId : null,
          isApproved ? nowIso : null,
          nowIso
        );
      }
    }

    // 1. Seed an OPEN trip request from Elif Yılmaz with 2 driver bids waiting for Passenger's choice!
    const openTripId = 'trp_open_demo01';
    db.prepare(
      `INSERT INTO trip_requests
        (id, passenger_id, pickup_region, dropoff_region, pickup_exact_address, dropoff_exact_address,
         pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, scheduled_at, is_immediate,
         passenger_count, luggage_count, vehicle_category, vehicle_requirements_json,
         estimated_distance_km, passenger_offer_try, private_notes, status, version,
         expires_at, created_at, updated_at)
       VALUES (?, ?, 'Kadıköy / Moda', 'Arnavutköy / İstanbul Havalimanı',
               'Caferağa Mah. Moda Cad. No: 48 Daire: 4 Kadıköy/İstanbul',
               'İstanbul Havalimanı Dış Hatlar Gidiş CIP Kapısı 2',
               40.9848, 29.0254, 41.2599, 28.7427, ?, 1,
               2, 2, 'KONFOR', ?, 54, 1450,
               'Zil çalışmıyor, apartman önüne gelince çaldırabilirsiniz. 2 büyük valizimiz var.',
               'OPEN', 1, ?, ?, ?)`
    ).run(
      openTripId,
      passenger1Id,
      nowIso,
      JSON.stringify(['Geniş Bagaj', 'Ücretsiz Wi-Fi / Şarj']),
      fortyFiveMinsAheadIso,
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO trip_applications
        (id, trip_request_id, driver_id, proposed_price_try, eta_minutes, cover_note, status, created_at, updated_at)
       VALUES (?, ?, ?, 1500, 6, 'Moda Caddesi yakınındayım, geniş bagajlı Vito aracımla 6 dakikada kapınızdayım.', 'PENDING', ?, ?)`
    ).run('app_demo_ahmet', openTripId, driver1Id, nowIso, nowIso);

    db.prepare(
      `INSERT INTO trip_applications
        (id, trip_request_id, driver_id, proposed_price_try, eta_minutes, cover_note, status, created_at, updated_at)
       VALUES (?, ?, ?, 1380, 9, 'Hibrit konfor sedan aracımla sessiz ve güvenli havalimanı transferi sağlayabilirim.', 'PENDING', ?, ?)`
    ).run('app_demo_zeynep', openTripId, driver2Id, nowIso, nowIso);

    // 2. Seed a COMPLETED historical trip (Mert Kaya + Ahmet Demir) with captured payment & payout & review
    const completedTripId = 'trp_done_demo02';
    const completedAppId = 'app_done_demo02';
    const completedMatchId = 'mtc_done_demo02';
    const completedPayId = 'pay_done_demo02';

    db.prepare(
      `INSERT INTO trip_requests
        (id, passenger_id, pickup_region, dropoff_region, pickup_exact_address, dropoff_exact_address,
         scheduled_at, is_immediate, passenger_count, luggage_count, vehicle_category,
         vehicle_requirements_json, estimated_distance_km, passenger_offer_try, private_notes,
         status, version, expires_at, created_at, updated_at)
       VALUES (?, ?, 'Beşiktaş / Levent', 'Pendik / Sabiha Gökçen Havalimanı',
               'Büyükdere Cad. Kanyon AVM Önü Levent/Beşiktaş',
               'Sabiha Gökçen İç Hatlar Gidiş Terminali',
               ?, 0, 3, 3, 'VIP_MINIVAN', '["Geniş Bagaj"]', 42, 1300, '',
               'COMPLETED', 5, ?, ?, ?)`
    ).run(completedTripId, passenger2Id, twoHoursAgoIso, oneHourAgoIso, twoHoursAgoIso, oneHourAgoIso);

    db.prepare(
      `INSERT INTO trip_applications
        (id, trip_request_id, driver_id, proposed_price_try, eta_minutes, cover_note, status, created_at, updated_at)
       VALUES (?, ?, ?, 1200, 8, 'VIP Vito aracımla zamanında karşılama.', 'ACCEPTED', ?, ?)`
    ).run(completedAppId, completedTripId, driver1Id, twoHoursAgoIso, twoHoursAgoIso);

    db.prepare(
      `INSERT INTO matches
        (id, trip_request_id, application_id, passenger_id, driver_id,
         agreed_price_try, commission_rate_bps, commission_amount_try, driver_net_amount_try,
         boarding_pin, status, reserved_at, confirmed_at, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, 1200, 1500, 180, 1020, '4829', 'COMPLETED', ?, ?, ?, ?)`
    ).run(
      completedMatchId,
      completedTripId,
      completedAppId,
      passenger2Id,
      driver1Id,
      twoHoursAgoIso,
      twoHoursAgoIso,
      twoHoursAgoIso,
      oneHourAgoIso
    );

    db.prepare(
      `INSERT INTO payment_transactions
        (id, match_id, trip_request_id, passenger_id, driver_id, provider, environment,
         provider_ref, payment_method_masked, gross_amount_try, commission_amount_try,
         driver_net_amount_try, status, raw_metadata_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'test_escrow_gateway', 'TEST', 'test_pi_demo0001',
               'Test Kart •••• 4242', 1200, 180, 1020, 'CAPTURED', '{"seeded":true}', ?, ?)`
    ).run(
      completedPayId,
      completedMatchId,
      completedTripId,
      passenger2Id,
      driver1Id,
      twoHoursAgoIso,
      oneHourAgoIso
    );

    db.prepare(
      `INSERT INTO payout_records
        (id, match_id, driver_id, payment_transaction_id, net_amount_try, status, payout_iban_masked, created_at)
       VALUES (?, ?, ?, ?, 1020, 'PENDING', ?, ?)`
    ).run(
      'pyo_done_demo02',
      completedMatchId,
      driver1Id,
      completedPayId,
      maskIban('TR440006200011100006677881'),
      oneHourAgoIso
    );

    db.prepare(
      `INSERT INTO trip_reviews
        (id, trip_request_id, match_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, created_at)
       VALUES (?, ?, ?, ?, ?, 'PASSENGER', 5, 'Son derece kibar ve dakik bir sürücüydü, araç tertemizdi.', ?)`
    ).run(createId('rev'), completedTripId, completedMatchId, passenger2Id, driver1Id, oneHourAgoIso);

    db.prepare(
      `INSERT INTO support_tickets
        (id, user_id, trip_request_id, category, subject, description, status, created_at, updated_at)
       VALUES (?, ?, ?, 'ODEME', 'Kurumsal fatura talebi hakkında',
               'Tamamlanan Sabiha Gökçen yolculuğum için şirket adına komisyon ve taşıma faturası örneği rica ediyorum.',
               'OPEN', ?, ?)`
    ).run('tkt_demo_01', passenger2Id, completedTripId, oneHourAgoIso, oneHourAgoIso);
  });
}
