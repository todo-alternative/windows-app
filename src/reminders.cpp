#include "reminders.h"

#include <algorithm>
#include <cmath>

namespace reminders {

std::vector<Task> fromMessage(const json::Value& message) {
  std::vector<Task> out;
  const json::Value& tasks = message["tasks"];
  if (tasks.type != json::Value::Type::Array) return out;
  for (const json::Value& t : tasks.array) {
    auto id = t["id"].str();
    const json::Value& at = t["reminder"];
    if (!id || id->empty() || at.type != json::Value::Type::Number || !std::isfinite(at.number)) continue;
    out.push_back({*id, t["title"].str().value_or(""), at.number});
  }
  // The page sends them sorted already; this is not something to rely on.
  std::stable_sort(out.begin(), out.end(), [](const Task& a, const Task& b) { return a.reminder < b.reminder; });
  return out;
}

Plan plan(const std::vector<Task>& tasks, int64_t shownThrough, int64_t now) {
  Plan p;
  const double from = static_cast<double>(std::max(shownThrough, now - kLateLimit));
  for (const Task& t : tasks) {
    if (t.reminder > from && t.reminder <= static_cast<double>(now)) p.due.push_back(t);
    if (!p.next && t.reminder > static_cast<double>(now)) p.next = timeOf(t.reminder);
  }
  return p;
}

std::set<std::string> current(const std::vector<Task>& tasks, int64_t now) {
  std::set<std::string> ids;
  for (const Task& t : tasks) {
    if (t.reminder <= static_cast<double>(now)) ids.insert(t.id);
  }
  return ids;
}

int64_t timeOf(double reminder) {
  // Far outside any real time: keep the arithmetic defined.
  if (reminder > 9e15) return 9'000'000'000'000'000LL;
  if (reminder < -9e15) return -9'000'000'000'000'000LL;
  return static_cast<int64_t>(std::ceil(reminder));
}

}  // namespace reminders
