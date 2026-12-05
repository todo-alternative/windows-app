// Tests of the shell's portable parts (src/json.cpp, src/reminders.cpp), run
// on the machine doing the testing: test/native.test.mjs compiles and runs
// this. Prints one line per failure and exits 1 if there were any.
#include <cmath>
#include <cstdio>
#include <string>

#include "../src/json.h"
#include "../src/reminders.h"

static int failures = 0;
#define CHECK(cond)                                                    \
  do {                                                                 \
    if (!(cond)) {                                                     \
      std::printf("FAILED %s:%d: %s\n", __FILE__, __LINE__, #cond);    \
      ++failures;                                                      \
    }                                                                  \
  } while (0)

using reminders::Task;

static std::vector<std::string> ids(const std::vector<Task>& tasks) {
  std::vector<std::string> out;
  for (const Task& t : tasks) out.push_back(t.id);
  return out;
}

static void testJson() {
  auto v = json::parse(R"( {"type":"reminders","tasks":[{"id":"a","title":"Caf\u00e9 \ud83d\ude00 \"x\"","reminder":1.5e3}],"n":null,"b":true} )");
  CHECK(v.has_value());
  CHECK((*v)["type"].str() == std::string("reminders"));
  CHECK((*v)["tasks"].array.size() == 1);
  CHECK((*v)["tasks"].array[0]["title"].str() == std::string("Caf\xC3\xA9 \xF0\x9F\x98\x80 \"x\""));
  CHECK((*v)["tasks"].array[0]["reminder"].number == 1500);
  CHECK((*v)["n"].type == json::Value::Type::Null);
  CHECK((*v)["b"].boolean);
  CHECK((*v)["missing"].type == json::Value::Type::Null);
  CHECK(!(*v)["type"]["deeper"].str());

  for (const char* bad : {"", "{", "[1,]", "{\"a\":}", "01", "1.", "-", "\"\\x\"", "\"a\nb\"", "nul", "[1] 2", "{'a':1}"}) {
    if (json::parse(bad)) {
      std::printf("FAILED: accepted %s\n", bad);
      ++failures;
    }
  }
  std::string deep(1000, '[');
  CHECK(!json::parse(deep + std::string(1000, ']')));
  // A lone surrogate becomes U+FFFD rather than invalid UTF-8.
  CHECK(json::parse("\"\\ud800\"")->str() == std::string("\xEF\xBF\xBD"));

  CHECK(json::quote("a\"b\\c\n\x01") == "\"a\\\"b\\\\c\\n\\u0001\"");
  // What quote writes, parse reads back.
  std::string odd = "tab\there \xE2\x82\xAC \x1F end";
  CHECK(json::parse(json::quote(odd))->str() == odd);
}

static void testFromMessage() {
  auto msg = json::parse(R"({"type":"reminders","tasks":[
    {"id":"late","title":"B","reminder":2000},
    {"id":"early","title":"A","reminder":1000},
    {"id":"","title":"no id","reminder":5},
    {"id":"no-time","title":"x"},
    {"id":"string-time","title":"x","reminder":"1000"},
    {"id":"untitled","reminder":3000},
    {"title":"no id at all","reminder":5}
  ]})");
  auto tasks = reminders::fromMessage(*msg);
  CHECK((ids(tasks) == std::vector<std::string>{"early", "late", "untitled"}));
  CHECK(tasks[2].title.empty());
  CHECK(reminders::fromMessage(*json::parse(R"({"type":"reminders"})")).empty());
}

static void testPlan() {
  const int64_t H = 3'600'000;
  const int64_t now = 100 * H;
  std::vector<Task> tasks = {
      {"too-late", "", static_cast<double>(now - 25 * H)},
      {"shown-before", "", static_cast<double>(now - 2 * H)},
      {"came-due", "", static_cast<double>(now - 30 * 60'000)},
      {"exactly-now", "", static_cast<double>(now)},
      {"soon", "", static_cast<double>(now + 10 * 60'000) + 0.25},
      {"later", "", static_cast<double>(now + H)},
  };

  // Shown through an hour ago: what came due since is due now.
  auto p = reminders::plan(tasks, now - H, now);
  CHECK((ids(p.due) == std::vector<std::string>{"came-due", "exactly-now"}));
  CHECK(p.next == now + 10 * 60'000 + 1);  // rounded up, never early

  // Nothing new since the last look.
  p = reminders::plan(tasks, now, now);
  CHECK(p.due.empty());

  // After a long time off, only the last day's reminders are shown.
  p = reminders::plan(tasks, now - 1000 * H, now);
  CHECK((ids(p.due) == std::vector<std::string>{"shown-before", "came-due", "exactly-now"}));

  // Nothing to come.
  p = reminders::plan({tasks[0], tasks[1]}, now - H, now);
  CHECK(!p.next);

  // A reminder exactly at "shown through" was dealt with then.
  p = reminders::plan({{"edge", "", static_cast<double>(now - H)}}, now - H, now);
  CHECK(p.due.empty());

  // Notifications stay up for the tasks whose time has come, and only those.
  auto cur = reminders::current(tasks, now);
  CHECK((cur == std::set<std::string>{"too-late", "shown-before", "came-due", "exactly-now"}));

  CHECK(reminders::timeOf(1000.0) == 1000);
  CHECK(reminders::timeOf(1000.1) == 1001);
  CHECK(reminders::timeOf(-1000.5) == -1000);
  CHECK(reminders::timeOf(1e300) > 0);
}

int main() {
  testJson();
  testFromMessage();
  testPlan();
  if (failures) {
    std::printf("%d failed\n", failures);
    return 1;
  }
  std::printf("all passed\n");
  return 0;
}
