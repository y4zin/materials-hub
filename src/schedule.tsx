import { useEffect, useState } from 'react';

export type ScheduleLesson = {
  id: string;
  start: number;
  end: number;
  subject: string;
  instructor: string;
};

export type ScheduleDay = {
  id: string;
  label: string;
  lessons: ScheduleLesson[];
};

export type WeeklySchedule = {
  academicYear: string;
  semester: string;
  studyType: string;
  stage: string;
  section: string;
  days: ScheduleDay[];
};

export const PERIODS = [
  '2:30 - 3:30',
  '3:30 - 4:30',
  '4:30 - 5:30',
  '5:30 - 6:30',
  '6:30 - 7:30',
  '7:30 - 8:30',
];

export const DAY_IDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];

export const DEFAULT_SCHEDULE: WeeklySchedule = {
  academicYear: '2026 - 2027',
  semester: 'الفصل الدراسي الأول',
  studyType: 'الدراسة الصباحية',
  stage: 'المرحلة الأولى',
  section: 'الشعبة A',
  days: [
    { id: 'sunday', label: 'الأحد', lessons: [
      { id: 'sun-1', start: 0, end: 2, subject: 'ورشة هندسية', instructor: 'م.م. علي صباح نوري' },
      { id: 'sun-2', start: 2, end: 6, subject: 'رسم هندسي بالحاسوب I', instructor: 'م.م. ابراهيم عبد الوهاب\nأ.م. اسراء علي عبود\nم.م. دعاء عايد\nم.م. شيماء شهاب' },
    ] },
    { id: 'monday', label: 'الإثنين', lessons: [
      { id: 'mon-1', start: 0, end: 2, subject: 'فيزياء المواد', instructor: 'م. احمد كمال محمود' },
      { id: 'mon-2', start: 2, end: 6, subject: 'ت. ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
    ] },
    { id: 'tuesday', label: 'الثلاثاء', lessons: [
      { id: 'tue-1', start: 0, end: 2, subject: 'الديمقراطية وحقوق الإنسان', instructor: 'م.م. نور ضياء مشفي' },
      { id: 'tue-2', start: 2, end: 6, subject: 'ت. فيزياء المواد', instructor: 'م. احمد كمال محمود' },
    ] },
    { id: 'wednesday', label: 'الأربعاء', lessons: [
      { id: 'wed-1', start: 0, end: 2, subject: 'عربي', instructor: 'م. كوثر سلمان جواد' },
      { id: 'wed-2', start: 2, end: 6, subject: 'رياضيات', instructor: 'م.د. احمد حافظ محمد' },
    ] },
    { id: 'thursday', label: 'الخميس', lessons: [
      { id: 'thu-1', start: 0, end: 3, subject: 'ميكانيك هندسي / سكون', instructor: 'أ.م. علي عبد سلمان' },
      { id: 'thu-2', start: 3, end: 6, subject: 'ت. رياضيات', instructor: 'م.د. احمد حافظ محمد' },
    ] },
  ],
};

function cloneSchedule(schedule: WeeklySchedule): WeeklySchedule {
  return JSON.parse(JSON.stringify(schedule)) as WeeklySchedule;
}

export function normalizeSchedule(value: unknown): WeeklySchedule {
  if (!value || typeof value !== 'object') return cloneSchedule(DEFAULT_SCHEDULE);
  const input = value as Partial<WeeklySchedule>;
  if (!Array.isArray(input.days)) return cloneSchedule(DEFAULT_SCHEDULE);
  const days = DAY_IDS.map((id, index) => {
    const source = input.days!.find((day) => day?.id === id);
    return {
      id,
      label: typeof source?.label === 'string' && source.label.trim() ? source.label : DEFAULT_SCHEDULE.days[index].label,
      lessons: Array.isArray(source?.lessons) ? source.lessons.flatMap((lesson, lessonIndex) => {
        if (!lesson || typeof lesson !== 'object') return [];
        const start = Number(lesson.start), end = Number(lesson.end);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > PERIODS.length || end <= start) return [];
        return [{
          id: String(lesson.id || `${id}-${lessonIndex + 1}`),
          start, end,
          subject: typeof lesson.subject === 'string' ? lesson.subject : '',
          instructor: typeof lesson.instructor === 'string' ? lesson.instructor : '',
        }];
      }) : cloneSchedule(DEFAULT_SCHEDULE).days[index].lessons,
    };
  });
  return {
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

function lessonAt(day: ScheduleDay, slot: number) {
  return day.lessons.find((lesson) => lesson.start <= slot && lesson.end > slot);
}

function validateSchedule(schedule: WeeklySchedule): string {
  if ([schedule.academicYear, schedule.semester, schedule.studyType, schedule.stage, schedule.section].some((value) => !value.trim())) return 'أكمل بيانات عنوان الجدول قبل الحفظ.';
  for (const day of schedule.days) {
    if (!day.label.trim()) return 'اكتب اسم كل يوم في الجدول.';
    const lessons = day.lessons.filter((lesson) => lesson.subject.trim() || lesson.instructor.trim()).slice().sort((a, b) => a.start - b.start);
    for (let index = 0; index < lessons.length; index += 1) {
      const lesson = lessons[index];
      if (!lesson.subject.trim()) return `أدخل اسم المادة في يوم ${day.label}.`;
      if (lesson.start < 0 || lesson.end > PERIODS.length || lesson.start >= lesson.end) return `تحقق من وقت مادة «${lesson.subject}» يوم ${day.label}.`;
      if (index > 0 && lessons[index - 1].end > lesson.start) return `يوجد تداخل بين حصتين يوم ${day.label}.`;
    }
  }
  return '';
}

export function SchedulePage({ schedule, isAdmin, loading, loadError, onSave }: {
  schedule: WeeklySchedule;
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
  const displayed = editing ? working : schedule;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function startEditing() {
    setWorking(cloneSchedule(schedule));
    setEditorError('');
    setEditing(true);
  }

  function cancelEditing() {
    setWorking(cloneSchedule(schedule));
    setEditorError('');
    setEditing(false);
  }

  function updateMetadata(field: 'academicYear' | 'semester' | 'studyType' | 'stage' | 'section', value: string) {
    setWorking((current) => ({ ...current, [field]: value }));
  }

  function updateDayLabel(dayId: string, label: string) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? { ...day, label } : day) }));
  }

  function updateLesson(dayId: string, lessonId: string, field: keyof ScheduleLesson, value: string | number) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? {
      ...day, lessons: day.lessons.map((lesson) => lesson.id === lessonId ? { ...lesson, [field]: value } : lesson),
    } : day) }));
  }

  function addLesson(dayId: string) {
    const day = working.days.find((item) => item.id === dayId);
    if (!day) return;
    const busy = new Set(day.lessons.flatMap((lesson) => Array.from({ length: lesson.end - lesson.start }, (_, offset) => lesson.start + offset)));
    const start = Array.from({ length: PERIODS.length }, (_, index) => index).find((slot) => !busy.has(slot));
    if (start === undefined) { setEditorError(`لا توجد فترة فارغة يوم ${day.label}.`); return; }
    setEditorError('');
    setWorking((current) => ({ ...current, days: current.days.map((item) => item.id === dayId ? {
      ...item, lessons: [...item.lessons, { id: `${dayId}-${Date.now()}`, start, end: start + 1, subject: '', instructor: '' }],
    } : item) }));
  }

  function removeLesson(dayId: string, lessonId: string) {
    setWorking((current) => ({ ...current, days: current.days.map((day) => day.id === dayId ? { ...day, lessons: day.lessons.filter((lesson) => lesson.id !== lessonId) } : day) }));
  }

  async function saveChanges() {
    const candidate: WeeklySchedule = { ...working, days: working.days.map((day) => ({
      ...day,
      lessons: day.lessons.filter((lesson) => lesson.subject.trim() || lesson.instructor.trim()).map((lesson) => ({ ...lesson, subject: lesson.subject.trim(), instructor: lesson.instructor.trim() })).sort((a, b) => a.start - b.start),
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
          <tr className="schedule-title-row"><th colSpan={4}><div className="schedule-college-title">كلية الهندسة - قسم هندسة المواد</div><div className="schedule-year-title">جدول الدروس الأسبوعي العام الدراسي {displayed.academicYear}</div><div className="schedule-term-title">{displayed.semester} / {displayed.studyType}</div><div className="schedule-stage-title">{displayed.stage} / {displayed.section}</div></th></tr>
          <tr className="schedule-head-row"><th rowSpan={2} className="schedule-day-head">اليوم</th><th rowSpan={2} className="schedule-time-head">الوقت</th><th colSpan={2} className="schedule-stage-head">{displayed.stage}</th></tr>
          <tr className="schedule-subhead-row"><th>المادة</th><th>المحاضر</th></tr>
        </thead>
        <tbody>
          {displayed.days.map((day) => {
            const isToday = day.id === todayId;
            return Array.from({ length: PERIODS.length }, (_, slot) => {
              const startingLesson = day.lessons.find((lesson) => lesson.start === slot);
              const activeLesson = lessonAt(day, slot);
              return <tr key={`${day.id}-${slot}`} className={`${slot === 0 ? 'schedule-day-start ' : ''}${isToday ? 'schedule-today-row' : ''}`}>
                {slot === 0 && <th rowSpan={PERIODS.length} scope="rowgroup" className={`schedule-day-cell ${isToday ? 'schedule-today-cell' : ''}`} aria-label={isToday ? `${day.label}، اليوم الحالي` : day.label}>{day.label}</th>}
                <td className="schedule-time-cell" dir="ltr">{PERIODS[slot]}</td>
                {startingLesson ? <><td rowSpan={startingLesson.end - startingLesson.start} className="schedule-content-cell">{startingLesson.subject}</td><td rowSpan={startingLesson.end - startingLesson.start} className="schedule-instructor-cell">{startingLesson.instructor}</td></> : !activeLesson && <><td className="schedule-empty-cell" aria-label="لا توجد مادة مسجلة" /><td className="schedule-empty-cell" /></>}
              </tr>;
            });
          })}
        </tbody>
      </table>
      {loading && <div className="schedule-loading" role="status">جارٍ تحميل الجدول المشترك…</div>}
    </div>
    {isAdmin && <div className="schedule-admin-tools">{!editing ? <button type="button" className="schedule-edit-button" onClick={startEditing}>تعديل الجدول</button> : <div className="schedule-editor-panel">
      <div className="schedule-editor-heading"><div><b>تعديل بيانات الجدول</b><small>تظهر التغييرات لجميع المستخدمين بعد الحفظ.</small></div><span>وضع المشرف</span></div>
      <div className="schedule-metadata-grid">
        <label>العام الدراسي<input value={working.academicYear} onChange={(event) => updateMetadata('academicYear', event.target.value)} maxLength={40} /></label>
        <label>الفصل الدراسي<input value={working.semester} onChange={(event) => updateMetadata('semester', event.target.value)} maxLength={40} /></label>
        <label>نوع الدراسة<input value={working.studyType} onChange={(event) => updateMetadata('studyType', event.target.value)} maxLength={40} /></label>
        <label>المرحلة<input value={working.stage} onChange={(event) => updateMetadata('stage', event.target.value)} maxLength={40} /></label>
        <label>الشعبة<input value={working.section} onChange={(event) => updateMetadata('section', event.target.value)} maxLength={40} /></label>
      </div>
      <div className="schedule-editor-days">{working.days.map((day) => <fieldset className="schedule-editor-day" key={day.id}>
        <legend>{day.label}</legend>
        <label className="schedule-day-name">اسم اليوم<input value={day.label} onChange={(event) => updateDayLabel(day.id, event.target.value)} maxLength={24} /></label>
        {day.lessons.slice().sort((a, b) => a.start - b.start).map((lesson) => <div className="schedule-editor-lesson" key={lesson.id}>
          <div className="schedule-period-fields"><label>من<select value={lesson.start} onChange={(event) => updateLesson(day.id, lesson.id, 'start', Number(event.target.value))}>{PERIODS.map((period, index) => <option value={index} key={period}>{period.split(' - ')[0]}</option>)}</select></label><label>إلى<select value={lesson.end} onChange={(event) => updateLesson(day.id, lesson.id, 'end', Number(event.target.value))}>{PERIODS.map((period, index) => <option value={index + 1} key={period}>{period.split(' - ')[1]}</option>)}</select></label></div>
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
