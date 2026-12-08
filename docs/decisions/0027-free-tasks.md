# 0027 Free tasks, reminders and views

Date: 2026-12-08. Meeting 3 (task manager), planned for 0.3 phase 5.

## Decision
- Beside the stage tasks of a case there are free tasks (`todos`). A free task has a title, a note, an assignee, a deadline, a priority (فوری, عادی, هر وقت شد), a checklist, an optional link to one case, party, project or deal, and an optional repeat (every day, week or month).
- tasks.write creates and assigns. The assignee, the creator or an admin changes a task. Tasks are cancelled, never deleted.
- When a repeated task is done, the next one is made with the next deadline and a fresh checklist (a monthly task on the 31st moves to the month's last day). Undo within ten minutes by the same person reopens the task and cancels the next one.
- Reminders go a day before, on the day, and once when late. They go in-app and to Bale for people who linked Bale, through the job queue, once per kind (`todo_reminders`). When a task is late, the creator is told too.
- «امروز» has four views in the address (`?view=`): today (urgent free tasks join the list), mine, given to others, and team (reports.read). The case page lists the case's free tasks and makes new ones linked to it. The dashboard lists late tasks by person.

## Not done
- Tasks for party users (the portal has its own obligations).
- Time tracking.
