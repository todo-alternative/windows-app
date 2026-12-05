// Which reminders this computer should show, and when to look again
// (overview decision 21; formats.md section 5.6). Portable C++, free of
// Windows, so that it is tested on any machine; the shell does what this says.
// The same rules as the Android app's Reminders.kt.
//
// The store only holds each task's reminder time: nothing is written when a
// reminder is shown. So the shell keeps one time of its own, "shown through":
// every reminder up to then has been dealt with here. Each time it looks
// (when a timer goes off, after the page reports a change, after waking from
// sleep, after starting) it shows the reminders that came due since, and
// moves the time on. A reminder that came due while the computer was off or
// asleep, or that arrived by sync after its time, is therefore still shown,
// late, when the shell catches up.
#pragma once

#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "json.h"

namespace reminders {

// A reminder more than this long past is not shown at all: after a week with
// the computer off, last Monday's reminders are noise.
constexpr int64_t kLateLimit = 24 * 3'600'000LL;

// An open task with a reminder, as the page reports it.
struct Task {
  std::string id;
  std::string title;
  double reminder;  // ms since the epoch; any finite number
};

// The tasks from the page's { type: 'reminders', tasks } message, soonest
// first. Entries that are not well formed are left out.
std::vector<Task> fromMessage(const json::Value& message);

struct Plan {
  std::vector<Task> due;        // to notify about now
  std::optional<int64_t> next;  // when the next reminder comes
};

// tasks: the open tasks with a reminder, soonest first.
Plan plan(const std::vector<Task>& tasks, int64_t shownThrough, int64_t now);

// The tasks whose reminder has come and which are still open: a notification
// for any other task is out of date.
std::set<std::string> current(const std::vector<Task>& tasks, int64_t now);

// A reminder's time as whole milliseconds, never earlier than it.
int64_t timeOf(double reminder);

}  // namespace reminders
