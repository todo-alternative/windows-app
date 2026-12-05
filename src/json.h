// Just enough JSON for the messages the page sends (see web-app/js/shell.js).
// Portable C++, so that it is tested on any machine.
#pragma once

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace json {

struct Value {
  enum class Type { Null, Bool, Number, String, Array, Object };
  Type type = Type::Null;
  bool boolean = false;
  double number = 0;
  std::string string;  // UTF-8
  std::vector<Value> array;
  std::map<std::string, Value> object;

  // The member called `key` of an object, or null if there is none (or this
  // is not an object).
  const Value& operator[](const std::string& key) const;
  // The string, or nullopt if this is not a string.
  std::optional<std::string> str() const;
};

// nullopt if `text` is not valid JSON.
std::optional<Value> parse(const std::string& text);

// `s` (UTF-8) as a JSON string literal, quotes included.
std::string quote(const std::string& s);

}  // namespace json
