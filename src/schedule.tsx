import { useEffect, useState } from 'react';

export type ScheduleLesson = {
  id: string;
  start: string;
  end: string;
  subject: string;
  instructor: string;
};

export type ScheduleDay = {
  id: string;
  label: string;
  lessons: ScheduleLesson[];
};

export type WeeklySchedule = {
  collegeName: string;
  department: string;
  academicYear: string;
  semester: string;
  studyType: string;
  stage: string;
  section: string;
  days: ScheduleDay[];
};

export const DAY_IDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];
const LEGACY_FIRST_MINUTE = 2 * 60 + 30;
const DEFAULT_LESSON_MINUTES = 60;

function clockMinutes(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

function minutesClock(value: number): string {
  const safe = Math.max(0, Math.min(23 * 60 + 59, value));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export const DEFAULT_SCHEDULE: WeeklySchedule = {
  collegeName: 'كلية الهندسة',
  department: 'هندسة المواد',
  academicYear: '2026 - 2027',
  semester: 'الفصل الدراسي الأول',
  studyType: 'الدراسة الصباحية',
  stage: 'المرحلة الأولى',
  section: 'الشعبة A',
  days: [
    { id: 'sunday', label: 'الأحد', lessons: [
      { id: 'sun-1', start: '02:30', end: '04:30', subject: 'ورشة هندسية', instructor: 'م.م. علي صباح نوري' },
      { id: 'sun-2', start: '04:30', end: '08:30', subject: 'رسم هندسي بالحاسوب I', instructor: 'م.م. ابراهيم عبد الوهاب\nأ.م. اسراء علي عبود\nم.م. دعاء عايد\nم.م. شيماء شهاب' },
    ] },
    { id: 'monday', label: 'الإثنين', lessons: [
      { id: 'mon-1', start: '02:30', end: '04:30', subject: 'فيزياء المواد', instructor: 'م. احمد كمال محمود' },
      { id: 'mon-2', start: '04:30', end: '08:30', subject: 'ت. ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
    ] },
    { id: 'tuesday', label: 'الثلاثاء', lessons: [
      { id: 'tue-1', start: '02:30', end: '04:30', subject: 'الديمقراطية وحقوق الإنسان', instructor: 'م.م. نور ضياء مشفي' },
      { id: 'tue-2', start: '04:30', end: '08:30', subject: 'ت. فيزياء المواد', instructor: 'م. احمد كمال محمود' },
    ] },
    { id: 'wednesday', label: 'الأربعاء', lessons: [
      { id: 'wed-1', start: '02:30', end: '04:30', subject: 'عربي', instructor: 'م. كوثر سلمان جواد' },
      { id: 'wed-2', start: '04:30', end: '08:30', subject: 'رياضيات', instructor: 'م.د. احمد حافظ محمد' },
    ] },
    { id: 'thursday', label: 'الخميس', lessons: [
      { id: 'thu-1', start: '02:30', end: '05:30', subject: 'ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
      { id: 'thu-2', start: '05:30', end: '08:30', subject: 'ت. رياضيات', instructor: 'م.د. احمد حافظ محمد' },
    ] },
  ],
};

function cloneSchedule(schedule: WeeklySchedule): WeeklySchedule {
  return JSON.parse(JSON.stringify(schedule)) as WeeklySchedule;
}

function normalizeClock(value: unknown, legacy: boolean, isEnd: boolean): string | null {
  if (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value;
  // Convert the six-slot format saved by the previous version without losing schedules.
  if (legacy && Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 6) {
    const minute = LEGACY_FIRST_MINUTE + Number(value) * 60;
    return isEnd && minute >= 24 * 60 ? null : minutesClock(minute);
  }
  return null;
}

export function normalizeSchedule(value: unknown): WeeklySchedule {
  if (!value || typeof value !== 'object') return cloneSchedule(DEFAULT_SCHEDULE);
  const input = value as Partial<WeeklySchedule> & Record<string, unknown>;
  if (!Array.isArray(input.days)) return cloneSchedule(DEFAULT_SCHEDULE);
  const days = DAY_IDS.map((id, index) => {
    const source = input.days!.find((day) => day?.id === id);
    return {
      id,
      label: typeof source?.label === 'string' && source.label.trim() ? source.label : DEFAULT_SCHEDULE.days[index].label,
      lessons: Array.isArray(source?.lessons) ? source.lessons.flatMap((lesson, lessonIndex) => {
        if (!lesson || typeof lesson !== 'object') return [];
        const record = lesson as ScheduleLesson & Record<string, unknown>;
        const legacy = typeof record.start === 'number' || typeof record.end === 'number';
        const start = normalizeClock(record.start, legacy, false);
        const end = normalizeClock(record.end, legacy, true);
        if (!start || !end || clockMinutes(start) >= clockMinutes(end)) return [];
        return [{
          id: String(record.id || `${id}-${lessonIndex + 1}`),
          start,
          end,
          subject: typeof record.subject === 'string' ? record.subject : '',
          instructor: typeof record.instructor === 'string' ? record.instructor : '',
        }];
      }) : cloneSchedule(DEFAULT_SCHEDULE).days[index].lessons,
    };
  });
  return {
    collegeName: typeof input.collegeName === 'string' && input.collegeName.trim() ? input.collegeName : DEFAULT_SCHEDULE.collegeName,
    department: typeof input.department === 'string' && input.department.trim() ? input.department : DEFAULT_SCHEDULE.department,
    academicYear: typeof input.academicYear === 'string' && input.academicYear.trim() ? input.academicYear : DEFAULT_SCHEDULE.academicYear,
    semester: typeof input.semester === 'string' && input.semester.trim() ? input.semester : DEFAULT_SCHEDULE.semester,
    studyType: typeof input.studyType === 'string' && input.studyType.trim() ? input.studyType : DEFAULT_SCHEDULE.studyType,
    stage: typeof input.stage === 'string' && input.stage.trim() ? input.stage : DEFAULT_SCHEDULE.stage,
    section: typeof input.section === 'string' && input.section.trim() ? input.section : DEFAULT_SCHEDULE.section,
    days,
  };
}

function currentBaghdadDay(now: number) {
  const englishDay = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Baghdad' }).format(now).toLowerCase();
  return ({ sunday: 'sunday', monday: 'monday', tuesday: 'tuesday', wednesday: 'wednesday', thursday: 'thursday', friday: 'friday', saturday: 'saturday' } as Record<string, string>)[englishDay] || 'sunday';
}

function validateSchedule(schedule: WeeklySchedule): string {
  const requiredFields = [schedule.collegeName, schedule.department, schedule.academicYear, schedule.semester, schedule.studyType, schedule.stage, schedule.section];
  if (requiredFields.some((value) => !value.trim())) return 'أكمل بيانات عنوان الجدول قبل الحفظ.';
  for (const day of schedule.days) {
    if (!day.label.trim()) return 'اكتب اسم كل يوم في الجدول.';
    const lessons = day.lessons.filter((lesson) => lesson.subject.trim() || lesson.instructor.trim()).slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
    for (let index = 0; index < lessons.length; index += 1) {
      const lesson = lessons[index];
      const start = clockMinutes(lesson.start), end = clockMinutes(lesson.end);
      if (!lesson.subject.trim()) return `أدخل اسم المادة في يوم ${day.label}.`;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 23 * 60 + 59 || start >= end) return `تحقق من وقت مادة «${lesson.subject}» يوم ${day.label}.`;
      if (index > 0 && clockMinutes(lessons[index - 1].end) > start) return `يوجد تداخل بين حصتين يوم ${day.label}.`;
    }
  }
  return '';
}

export function SchedulePage({ schedule, sectionName = '', isAdmin, loading, loadError, onSave }: {
  schedule: WeeklySchedule;
  sectionName?: string;
  isAdmin: boolean;
  loading: boolean;
  loadError: string;
  onSave: (schedule: WeeklySchedule) => Promise<void>;
}) {
  const [now, setNow] = useState(Date.now());
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState<WeeklySchedule>(() => cloneSchedule(schedule));
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const todayId = currentBaghdadDay(now);
  const sectionSchedule = sectionName && sectionName !== DEFAULT_SCHEDULE.department && schedule === DEFAULT_SCHEDULE
    ? { ...schedule, department: sectionName, days: schedule.days.map((day) => ({ ...day, lessons: [] })) }
    : schedule;
  const displayed = editing ? working : sectionSchedule;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function startEditing() {
    setWorking(cloneSchedule(sectionSchedule));
    setEditorError('');
    setEditing(true);
  }

  function cancelEditing() {
    setWorking(cloneSchedule(sectionSchedule));
    setEditorError('');
    setEditing(false);
  }

  function updateMetadata(field: 'collegeName' | 'department' | 'academicYear' | 'semester' | 'studyType' | 'stage' | 'section', value: string) {
    setWorking((current) => ({ ...current, [field]: value }));
  }

  function updateDayLabel(dayId: string, label: string) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? { ...day, label } : day) }));
  }

  function updateLesson(dayId: string, lessonId: string, field: keyof ScheduleLesson, value: string) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? {
      ...day, lessons: day.lessons.map((lesson) => lesson.id === lessonId ? { ...lesson, [field]: value } : lesson),
    } : day) }));
  }

  function addLesson(dayId: string) {
    const day = working.days.find((item) => item.id === dayId);
    if (!day) return;
    let startMinute = 8 * 60;
    while (startMinute + DEFAULT_LESSON_MINUTES < 23 * 60 + 59 && day.lessons.some((lesson) => startMinute < clockMinutes(lesson.end) && clockMinutes(lesson.start) < startMinute + DEFAULT_LESSON_MINUTES)) startMinute += 30;
    if (startMinute + DEFAULT_LESSON_MINUTES > 23 * 60 + 59) { setEditorError(`لا توجد فترة ساعة فارغة يوم ${day.label}.`); return; }
    const start = minutesClock(startMinute), end = minutesClock(startMinute + DEFAULT_LESSON_MINUTES);
    setEditorError('');
    setWorking((current) => ({ ...current, days: current.days.map((item) => item.id === dayId ? {
      ...item, lessons: [...item.lessons, { id: `${dayId}-${Date.now()}`, start, end, subject: '', instructor: '' }],
    } : item) }));
  }

  function removeLesson(dayId: string, lessonId: string) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? { ...day, lessons: day.lessons.filter((lesson) => lesson.id !== lessonId) } : day) }));
  }

  async function saveChanges() {
    const candidate: WeeklySchedule = { ...working, days: working.days.map((day) => ({
      ...day,
      lessons: day.lessons.filter((lesson) => lesson.subject.trim() || lesson.instructor.trim()).map((lesson) => ({ ...lesson, subject: lesson.subject.trim(), instructor: lesson.instructor.trim() })).sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start)),
    })) };
    const validationError = validateSchedule(candidate);
    if (validationError) { setEditorError(validationError); return; }
    const cleaned = normalizeSchedule(candidate);
    setSaving(true);
    setEditorError('');
    try {
      await onSave(cleaned);
      setWorking(cloneSchedule(cleaned));
      setEditing(false);
    } catch (error) {
      setEditorError(error instanceof Error ? error.message : 'تعذر حفظ الجدول. حاول مرة أخرى.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="schedule-page" aria-labelledby="schedule-title">
    <div className="schedule-page-heading">
      <div><div className="eyebrow dark"><span />الجدول الدراسي</div><h1 id="schedule-title">جدول الدروس الأسبوعي</h1><p>جدول المرحلة والشعبة الدراسي</p></div>
      <div className={`schedule-today-badge ${displayed.days.some((day) => day.id === todayId) ? 'is-active' : ''}`}><span className="schedule-live-dot" /><span>اليوم في بغداد</span><b>{displayed.days.find((day) => day.id === todayId)?.label || new Intl.DateTimeFormat('ar-IQ', { weekday: 'long', timeZone: 'Asia/Baghdad' }).format(now)}</b></div>
    </div>
    {loadError && <div className="schedule-alert" role="status">{loadError}</div>}
    <div className="schedule-paper">
      <table className="schedule-table" aria-label="جدول الدروس الأسبوعي">
        <colgroup><col className="schedule-col-day" /><col className="schedule-col-time" /><col className="schedule-col-subject" /><col className="schedule-col-instructor" /></colgroup>
        <thead>
          <tr className="schedule-title-row"><th colSpan={4}><div className="schedule-college-title">{displayed.collegeName} - قسم {displayed.department}</div><div className="schedule-year-title">جدول الدروس الأسبوعي العام الدراسي {displayed.academicYear}</div><div className="schedule-term-title">{displayed.semester} / {displayed.studyType}</div><div className="schedule-stage-title">{displayed.stage} / {displayed.section}</div></th></tr>
          <tr className="schedule-head-row"><th rowSpan={2} className="schedule-day-head">اليوم</th><th rowSpan={2} className="schedule-time-head">الوقت</th><th colSpan={2} className="schedule-stage-head">{displayed.stage}</th></tr>
          <tr className="schedule-subhead-row"><th>المادة</th><th>المحاضر</th></tr>
        </thead>
        <tbody>
          {displayed.days.map((day) => {
            const isToday = day.id === todayId;
            const lessons = day.lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start));
            const rows: (ScheduleLesson | null)[] = lessons.length ? lessons : [null];
            return rows.map((lesson, index) => <tr key={`${day.id}-${lesson?.id || 'empty'}`} className={`${index === 0 ? 'schedule-day-start ' : ''}${isToday ? 'schedule-today-row' : ''}`}>
              {index === 0 && <th rowSpan={rows.length} scope="rowgroup" className={`schedule-day-cell ${isToday ? 'schedule-today-cell' : ''}`} aria-label={isToday ? `${day.label}، اليوم الحالي` : day.label}>{day.label}</th>}
              <td className="schedule-time-cell" dir="ltr">{lesson ? `${lesson.start} - ${lesson.end}` : '—'}</td>
              <td className={`schedule-content-cell${lesson ? '' : ' schedule-empty-cell'}`}>{lesson?.subject || ''}</td>
              <td className={`schedule-instructor-cell${lesson ? '' : ' schedule-empty-cell'}`}>{lesson?.instructor || ''}</td>
            </tr>);
          })}
        </tbody>
      </table>
      {loading && <div className="schedule-loading" role="status">جارٍ تحميل الجدول المشترك…</div>}
    </div>
    {isAdmin && <div className="schedule-admin-tools">{!editing ? <button type="button" className="schedule-edit-button" onClick={startEditing}>تعديل الجدول</button> : <div className="schedule-editor-panel">
      <div className="schedule-editor-heading"><div><b>تعديل بيانات الجدول</b><small>تظهر التغييرات لجميع المستخدمين بعد الحفظ.</small></div><span>وضع المشرف</span></div>
      <div className="schedule-metadata-grid">
        <label>اسم الكلية<input value={working.collegeName} onChange={(event) => updateMetadata('collegeName', event.target.value)} maxLength={80} placeholder="كلية الهندسة" /></label>
        <label>القسم الهندسي<input value={working.department} onChange={(event) => updateMetadata('department', event.target.value)} maxLength={80} placeholder="الهندسة المدنية أو هندسة المواد" /></label>
        <label>العام الدراسي<input value={working.academicYear} onChange={(event) => updateMetadata('academicYear', event.target.value)} maxLength={40} /></label>
        <label>الفصل الدراسي<input value={working.semester} onChange={(event) => updateMetadata('semester', event.target.value)} maxLength={40} /></label>
        <label>نوع الدراسة<input value={working.studyType} onChange={(event) => updateMetadata('studyType', event.target.value)} maxLength={40} /></label>
        <label>المرحلة<input value={working.stage} onChange={(event) => updateMetadata('stage', event.target.value)} maxLength={40} /></label>
        <label>الشعبة<input value={working.section} onChange={(event) => updateMetadata('section', event.target.value)} maxLength={40} /></label>
      </div>
      <div className="schedule-editor-days">{working.days.map((day) => <fieldset className="schedule-editor-day" key={day.id}>
        <legend>{day.label}</legend>
        <label className="schedule-day-name">اسم اليوم<input value={day.label} onChange={(event) => updateDayLabel(day.id, event.target.value)} maxLength={24} /></label>
        {day.lessons.slice().sort((a, b) => clockMinutes(a.start) - clockMinutes(b.start)).map((lesson) => <div className="schedule-editor-lesson" key={lesson.id}>
          <div className="schedule-period-fields"><label>من<input type="time" step={60} value={lesson.start} onChange={(event) => updateLesson(day.id, lesson.id, 'start', event.target.value)} /></label><label>إلى<input type="time" step={60} value={lesson.end} onChange={(event) => updateLesson(day.id, lesson.id, 'end', event.target.value)} /></label></div>
          <label>المادة<input value={lesson.subject} onChange={(event) => updateLesson(day.id, lesson.id, 'subject', event.target.value)} maxLength={100} /></label>
          <label>المحاضر / المحاضرون<textarea value={lesson.instructor} onChange={(event) => updateLesson(day.id, lesson.id, 'instructor', event.target.value)} maxLength={400} rows={2} /></label>
          <button type="button" className="schedule-remove-lesson" onClick={() => removeLesson(day.id, lesson.id)} aria-label={`حذف حصة ${lesson.subject || 'جديدة'} يوم ${day.label}`}>حذف</button>
        </div>)}
        <button type="button" className="schedule-add-lesson" onClick={() => addLesson(day.id)}>إضافة حصة +</button>
      </fieldset>)}</div>
      {editorError && <div className="schedule-alert" role="alert">{editorError}</div>}
      <div className="schedule-editor-actions"><button type="button" className="schedule-cancel-button" onClick={cancelEditing} disabled={saving}>إلغاء</button><button type="button" className="schedule-save-button" onClick={() => void saveChanges()} disabled={saving}>{saving ? 'جارٍ حفظ الجدول…' : 'حفظ الجدول للجميع'}</button></div>
    </div>}</div>}
  </section>;
}
