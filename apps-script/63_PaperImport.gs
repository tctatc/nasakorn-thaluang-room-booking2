/**
 * บันทึกใบคำขอกระดาษที่อนุมัติครบแล้วเข้าระบบย้อนหลัง (ก่อนเริ่มใช้ระบบออนไลน์)
 *
 * วิธีใช้: ข้อมูลอยู่ในไฟล์ *.local.gs (ไม่ขึ้น GitHub เพราะมีชื่อและเบอร์โทรจริง) ที่ประกาศ paperImportRecords_()
 * แล้วกด Run ฟังก์ชัน importPaperBookings ใน Apps Script Editor — เฉพาะเจ้าของโปรเจกต์เท่านั้นที่ทำได้ หน้าเว็บเรียกไม่ได้
 *
 * กติกา:
 *  - รหัสการจองคำนวณจาก วัน+ห้อง+เวลาเริ่ม — กด Run ซ้ำก็ไม่เพิ่มซ้ำ
 *  - ชนกับการจองที่มีอยู่ (รออนุมัติ/อนุมัติแล้ว) ข้ามรายการนั้นและบอกใน log ไม่ทับของเดิม
 *  - สถานะ "อนุมัติแล้ว" พร้อมผลลงนาม 3 ขั้นตามใบกระดาษ โดยระบุชัดว่าลงนามในกระดาษ ไม่ใช่กด PIN ในระบบ
 *  - ไม่ส่งแจ้งเตือน LINE (เป็นรายการย้อนหลัง)
 */
const PAPER_IMPORT_ACCOUNT = 'paper:import';
const PAPER_SIGN_NOTE = 'ลงนามในใบคำขอกระดาษ (บันทึกเข้าระบบย้อนหลัง)';

function importPaperBookings() {
  if (typeof paperImportRecords_ !== 'function') {
    const message = 'ไม่พบข้อมูลที่จะนำเข้า (ไฟล์ *.local.gs ที่มี paperImportRecords_) — ไม่มีอะไรเปลี่ยน';
    console.log(message);
    return message;
  }
  const log = importPaperBookings_(paperImportRecords_());
  console.log(log.join('\n'));
  return log.join('\n');
}

function importPaperBookings_(records) {
  return withScriptLock_(function () {
    const log = [];
    const rooms = readAll_(Domain.SHEET_ROOMS).objects.map(publicRoom_);
    const users = readAll_(Domain.SHEET_USERS).objects;
    const bookings = readAll_(Domain.SHEET_BOOKINGS).objects;
    const signerEmail = function (role) {
      const found = users.filter(function (row) { return String(row.role) === role && String(row.status) === 'active'; })[0];
      return found ? String(found.username) : '';
    };
    let added = 0;

    records.forEach(function (record, index) {
      const label = `#${index + 1} ${record.dateKey} ${record.roomCode} ${record.title}`;
      const room = rooms.filter(function (item) { return item.code === record.roomCode; })[0];
      if (!room) { log.push(`ข้าม ${label}: ไม่พบห้องรหัส ${record.roomCode}`); return; }
      const bookingId = `paper-${record.dateKey}-${record.roomCode}-${record.startMin}`;
      if (bookings.some(function (row) { return String(row.bookingId) === bookingId; })) {
        log.push(`มีแล้ว ${label}`);
        return;
      }
      const clash = bookings.filter(function (row) {
        return String(row.roomId) === room.roomId && Domain.normalizeDateKey(row.dateKey) === record.dateKey &&
          ['pending', 'confirmed'].indexOf(String(row.status)) >= 0 &&
          Domain.overlaps(record, { startMin: Number(row.startMin), endMin: Number(row.endMin) });
      })[0];
      if (clash) { log.push(`ข้าม ${label}: ชนกับการจอง ${clash.bookingId} ที่มีอยู่แล้ว`); return; }

      // ใบกระดาษส่วนใหญ่ไม่ได้ลงวันที่ของผู้ลงนาม — ใช้วันที่เขียนคำขอ ยกเว้นช่องที่ลงวันที่ไว้
      const writtenAt = Domain.fromDateKeyAndMinutes(record.writtenDateKey, 12 * 60).toISOString();
      const approvalLog = Domain.APPROVAL_STEPS.map(function (step) {
        const dated = record.signedDateKeys && record.signedDateKeys[step.step];
        return {
          step: step.step, decision: 'approve', email: signerEmail(step.role), name: step.printedName,
          at: dated ? Domain.fromDateKeyAndMinutes(dated, 12 * 60).toISOString() : writtenAt, reason: PAPER_SIGN_NOTE,
        };
      });
      const file = record.scanBase64
        ? saveAttachmentFile_(bookingId, { dataBase64: record.scanBase64, mimeType: 'image/jpeg', name: 'ใบคำขอกระดาษ-สแกน.jpg' })
        : null;
      const now = nowIso_();
      const row = {
        bookingId: bookingId, roomId: room.roomId, dateKey: record.dateKey, startMin: record.startMin, endMin: record.endMin,
        status: 'confirmed', title: record.title, approvalStep: 0, approvalLog: JSON.stringify(approvalLog), customLocation: '',
        bookerName: record.bookerName, roomCode: room.code, roomName: room.name,
        userEmail: PAPER_IMPORT_ACCOUNT, userName: 'บันทึกจากใบคำขอกระดาษ',
        department: record.department, attendees: record.attendees, equipment: '',
        note: 'บันทึกจากใบคำขอกระดาษที่อนุมัติครบแล้ว (แนบสแกนไว้)',
        requesterPosition: record.position, requesterPhone: record.phone || '',
        requestedFacilities: Domain.writeList(record.facilities || []), meetingType: '',
        extraFurnitureCount: record.extraFurniture || 0, otherFacility: '',
        termsAccepted: true, termsAcceptedAt: writtenAt, durationMin: record.endMin - record.startMin,
        startAt: Domain.fromDateKeyAndMinutes(record.dateKey, record.startMin).toISOString(),
        endAt: Domain.fromDateKeyAndMinutes(record.dateKey, record.endMin).toISOString(),
        createdBy: PAPER_IMPORT_ACCOUNT, createdAt: writtenAt, updatedBy: PAPER_IMPORT_ACCOUNT, updatedAt: now,
        trackingCode: newTrackingCode_(),
        attachmentFileId: file ? file.fileId : '', attachmentName: file ? 'ใบคำขอกระดาษ-สแกน.jpg' : '',
        attachmentMime: file ? 'image/jpeg' : '', attachmentSize: file ? Utilities.base64Decode(record.scanBase64).length : '',
      };
      appendObject_(Domain.SHEET_BOOKINGS, row);
      bookings.push(row);
      audit_('system', 'booking.paperImport', 'booking', bookingId, { roomId: room.roomId, dateKey: record.dateKey });
      added += 1;
      log.push(`เพิ่ม ${label} (${record.bookerName})`);
    });

    if (added > 0) bumpDataVersion_();
    log.push(`สรุป: เพิ่ม ${added} จาก ${records.length} รายการ`);
    return log;
  });
}
