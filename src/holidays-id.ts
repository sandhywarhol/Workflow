export interface IdHoliday {
  date: string; // YYYY-MM-DD
  nameId: string;
  nameEn: string;
  kind: 'holiday' | 'cuti';
}

// Official Indonesian National Holidays & Cuti Bersama (SKB 3 Menteri) 2026 & 2027
export const INDONESIA_HOLIDAYS: IdHoliday[] = [
  // -------- 2026: Hari Libur Nasional (17 hari) --------
  { date: '2026-01-01', nameId: 'Tahun Baru 2026 Masehi', nameEn: 'New Year 2026', kind: 'holiday' },
  { date: '2026-01-16', nameId: 'Isra Mikraj Nabi Muhammad SAW', nameEn: 'Isra Mikraj', kind: 'holiday' },
  { date: '2026-02-17', nameId: 'Tahun Baru Imlek 2577 Kongzili', nameEn: 'Chinese New Year 2577', kind: 'holiday' },
  { date: '2026-03-19', nameId: 'Hari Suci Nyepi (Tahun Baru Saka 1948)', nameEn: 'Nyepi (Balinese Day of Silence)', kind: 'holiday' },
  { date: '2026-03-21', nameId: 'Hari Raya Idulfitri 1447 H (Hari ke-1)', nameEn: 'Eid al-Fitr 1447 H (Day 1)', kind: 'holiday' },
  { date: '2026-03-22', nameId: 'Hari Raya Idulfitri 1447 H (Hari ke-2)', nameEn: 'Eid al-Fitr 1447 H (Day 2)', kind: 'holiday' },
  { date: '2026-04-03', nameId: 'Wafat Yesus Kristus (Jumat Agung)', nameEn: 'Good Friday', kind: 'holiday' },
  { date: '2026-04-05', nameId: 'Kebangkitan Yesus Kristus (Paskah)', nameEn: 'Easter Sunday', kind: 'holiday' },
  { date: '2026-05-01', nameId: 'Hari Buruh Internasional', nameEn: 'International Labor Day', kind: 'holiday' },
  { date: '2026-05-14', nameId: 'Kenaikan Yesus Kristus', nameEn: 'Ascension of Jesus Christ', kind: 'holiday' },
  { date: '2026-05-27', nameId: 'Hari Raya Iduladha 1447 H', nameEn: 'Eid al-Adha 1447 H', kind: 'holiday' },
  { date: '2026-05-31', nameId: 'Hari Raya Waisak 2570 BE', nameEn: 'Vesak Day 2570 BE', kind: 'holiday' },
  { date: '2026-06-01', nameId: 'Hari Lahir Pancasila', nameEn: 'Pancasila Day', kind: 'holiday' },
  { date: '2026-06-16', nameId: 'Tahun Baru Islam 1448 H (1 Muharam)', nameEn: 'Islamic New Year 1448 H', kind: 'holiday' },
  { date: '2026-08-17', nameId: 'Hari Kemerdekaan Republik Indonesia', nameEn: 'Indonesian Independence Day', kind: 'holiday' },
  { date: '2026-08-25', nameId: 'Maulid Nabi Muhammad SAW', nameEn: 'Prophet Muhammad Birthday (Maulid)', kind: 'holiday' },
  { date: '2026-12-25', nameId: 'Hari Raya Natal', nameEn: 'Christmas Day', kind: 'holiday' },

  // -------- 2026: Cuti Bersama (8 hari) --------
  { date: '2026-02-16', nameId: 'Cuti Bersama Tahun Baru Imlek', nameEn: 'Joint Leave: Chinese New Year', kind: 'cuti' },
  { date: '2026-03-18', nameId: 'Cuti Bersama Hari Suci Nyepi', nameEn: 'Joint Leave: Nyepi', kind: 'cuti' },
  { date: '2026-03-20', nameId: 'Cuti Bersama Idulfitri 1447 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2026-03-23', nameId: 'Cuti Bersama Idulfitri 1447 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2026-03-24', nameId: 'Cuti Bersama Idulfitri 1447 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2026-05-15', nameId: 'Cuti Bersama Kenaikan Yesus Kristus', nameEn: 'Joint Leave: Ascension Day', kind: 'cuti' },
  { date: '2026-05-28', nameId: 'Cuti Bersama Iduladha 1447 H', nameEn: 'Joint Leave: Eid al-Adha', kind: 'cuti' },
  { date: '2026-12-24', nameId: 'Cuti Bersama Hari Raya Natal', nameEn: 'Joint Leave: Christmas', kind: 'cuti' },

  // -------- 2027: Hari Libur Nasional (18 hari) --------
  { date: '2027-01-01', nameId: 'Tahun Baru 2027 Masehi', nameEn: 'New Year 2027', kind: 'holiday' },
  { date: '2027-01-05', nameId: 'Isra Mikraj Nabi Muhammad SAW', nameEn: 'Isra Mikraj', kind: 'holiday' },
  { date: '2027-02-06', nameId: 'Tahun Baru Imlek 2578 Kongzili', nameEn: 'Chinese New Year 2578', kind: 'holiday' },
  { date: '2027-03-08', nameId: 'Hari Suci Nyepi (Tahun Baru Saka 1949)', nameEn: 'Nyepi (Balinese Day of Silence)', kind: 'holiday' },
  { date: '2027-03-10', nameId: 'Hari Raya Idulfitri 1448 H (Hari ke-1)', nameEn: 'Eid al-Fitr 1448 H (Day 1)', kind: 'holiday' },
  { date: '2027-03-11', nameId: 'Hari Raya Idulfitri 1448 H (Hari ke-2)', nameEn: 'Eid al-Fitr 1448 H (Day 2)', kind: 'holiday' },
  { date: '2027-03-26', nameId: 'Wafat Yesus Kristus (Jumat Agung)', nameEn: 'Good Friday', kind: 'holiday' },
  { date: '2027-03-28', nameId: 'Kebangkitan Yesus Kristus (Paskah)', nameEn: 'Easter Sunday', kind: 'holiday' },
  { date: '2027-05-01', nameId: 'Hari Buruh Internasional', nameEn: 'International Labor Day', kind: 'holiday' },
  { date: '2027-05-06', nameId: 'Kenaikan Yesus Kristus', nameEn: 'Ascension of Jesus Christ', kind: 'holiday' },
  { date: '2027-05-17', nameId: 'Hari Raya Iduladha 1448 H', nameEn: 'Eid al-Adha 1448 H', kind: 'holiday' },
  { date: '2027-05-20', nameId: 'Hari Raya Waisak 2571 BE', nameEn: 'Vesak Day 2571 BE', kind: 'holiday' },
  { date: '2027-06-01', nameId: 'Hari Lahir Pancasila', nameEn: 'Pancasila Day', kind: 'holiday' },
  { date: '2027-06-06', nameId: 'Tahun Baru Islam 1449 H (1 Muharam)', nameEn: 'Islamic New Year 1449 H', kind: 'holiday' },
  { date: '2027-08-15', nameId: 'Maulid Nabi Muhammad SAW', nameEn: 'Prophet Muhammad Birthday (Maulid)', kind: 'holiday' },
  { date: '2027-08-17', nameId: 'Hari Kemerdekaan Republik Indonesia', nameEn: 'Indonesian Independence Day', kind: 'holiday' },
  { date: '2027-12-25', nameId: 'Hari Raya Natal', nameEn: 'Christmas Day', kind: 'holiday' },
  { date: '2027-12-26', nameId: 'Isra Mikraj Nabi Muhammad SAW (1449 H)', nameEn: 'Isra Mikraj (1449 H)', kind: 'holiday' },

  // -------- 2027: Cuti Bersama (8 hari) --------
  { date: '2027-02-05', nameId: 'Cuti Bersama Tahun Baru Imlek', nameEn: 'Joint Leave: Chinese New Year', kind: 'cuti' },
  { date: '2027-03-09', nameId: 'Cuti Bersama Idulfitri 1448 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2027-03-12', nameId: 'Cuti Bersama Idulfitri 1448 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2027-03-15', nameId: 'Cuti Bersama Idulfitri 1448 H', nameEn: 'Joint Leave: Eid al-Fitr', kind: 'cuti' },
  { date: '2027-03-25', nameId: 'Cuti Bersama Wafat Yesus Kristus', nameEn: 'Joint Leave: Good Friday', kind: 'cuti' },
  { date: '2027-05-18', nameId: 'Cuti Bersama Iduladha 1448 H', nameEn: 'Joint Leave: Eid al-Adha', kind: 'cuti' },
  { date: '2027-05-19', nameId: 'Cuti Bersama Hari Raya Waisak', nameEn: 'Joint Leave: Vesak Day', kind: 'cuti' },
  { date: '2027-12-24', nameId: 'Cuti Bersama Hari Raya Natal', nameEn: 'Joint Leave: Christmas', kind: 'cuti' },
];

export const NATIONAL_HOLIDAY_DATES = new Set(
  INDONESIA_HOLIDAYS.filter((h) => h.kind === 'holiday').map((h) => h.date),
);
