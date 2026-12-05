#include "json.h"

#include <cstdlib>
#include <cstring>

namespace json {

namespace {

const Value kNull;

class Parser {
 public:
  explicit Parser(const std::string& text) : p_(text.data()), end_(text.data() + text.size()) {}

  bool parseDocument(Value& out) {
    if (!parseValue(out, 0)) return false;
    skipSpace();
    return p_ == end_;
  }

 private:
  static constexpr int kMaxDepth = 64;
  const char* p_;
  const char* end_;

  void skipSpace() {
    while (p_ < end_ && (*p_ == ' ' || *p_ == '\t' || *p_ == '\n' || *p_ == '\r')) ++p_;
  }

  bool literal(const char* word) {
    size_t n = std::strlen(word);
    if (static_cast<size_t>(end_ - p_) < n || std::memcmp(p_, word, n) != 0) return false;
    p_ += n;
    return true;
  }

  bool parseValue(Value& out, int depth) {
    if (depth > kMaxDepth) return false;
    skipSpace();
    if (p_ == end_) return false;
    switch (*p_) {
      case 'n': out.type = Value::Type::Null; return literal("null");
      case 't': out.type = Value::Type::Bool; out.boolean = true; return literal("true");
      case 'f': out.type = Value::Type::Bool; out.boolean = false; return literal("false");
      case '"': out.type = Value::Type::String; return parseString(out.string);
      case '[': return parseArray(out, depth);
      case '{': return parseObject(out, depth);
      default: return parseNumber(out);
    }
  }

  bool parseNumber(Value& out) {
    // Check the JSON grammar, then let strtod do the arithmetic.
    const char* start = p_;
    const char* q = p_;
    if (q < end_ && *q == '-') ++q;
    if (q == end_) return false;
    if (*q == '0') {
      ++q;
    } else if (*q >= '1' && *q <= '9') {
      while (q < end_ && *q >= '0' && *q <= '9') ++q;
    } else {
      return false;
    }
    if (q < end_ && *q == '.') {
      ++q;
      if (q == end_ || *q < '0' || *q > '9') return false;
      while (q < end_ && *q >= '0' && *q <= '9') ++q;
    }
    if (q < end_ && (*q == 'e' || *q == 'E')) {
      ++q;
      if (q < end_ && (*q == '+' || *q == '-')) ++q;
      if (q == end_ || *q < '0' || *q > '9') return false;
      while (q < end_ && *q >= '0' && *q <= '9') ++q;
    }
    std::string digits(start, q);
    out.type = Value::Type::Number;
    out.number = std::strtod(digits.c_str(), nullptr);
    p_ = q;
    return true;
  }

  bool hex4(unsigned& out) {
    if (end_ - p_ < 4) return false;
    out = 0;
    for (int i = 0; i < 4; ++i) {
      char c = *p_++;
      out <<= 4;
      if (c >= '0' && c <= '9') out |= c - '0';
      else if (c >= 'a' && c <= 'f') out |= c - 'a' + 10;
      else if (c >= 'A' && c <= 'F') out |= c - 'A' + 10;
      else return false;
    }
    return true;
  }

  static void appendUtf8(std::string& s, unsigned cp) {
    if (cp < 0x80) {
      s += static_cast<char>(cp);
    } else if (cp < 0x800) {
      s += static_cast<char>(0xC0 | (cp >> 6));
      s += static_cast<char>(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
      s += static_cast<char>(0xE0 | (cp >> 12));
      s += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
      s += static_cast<char>(0x80 | (cp & 0x3F));
    } else {
      s += static_cast<char>(0xF0 | (cp >> 18));
      s += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
      s += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
      s += static_cast<char>(0x80 | (cp & 0x3F));
    }
  }

  bool parseString(std::string& out) {
    ++p_;  // the opening quote
    out.clear();
    while (p_ < end_) {
      char c = *p_++;
      if (c == '"') return true;
      if (static_cast<unsigned char>(c) < 0x20) return false;
      if (c != '\\') {
        out += c;
        continue;
      }
      if (p_ == end_) return false;
      switch (*p_++) {
        case '"': out += '"'; break;
        case '\\': out += '\\'; break;
        case '/': out += '/'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case 'u': {
          unsigned cp;
          if (!hex4(cp)) return false;
          if (cp >= 0xD800 && cp <= 0xDBFF && end_ - p_ >= 6 && p_[0] == '\\' && p_[1] == 'u') {
            const char* save = p_;
            p_ += 2;
            unsigned low;
            if (hex4(low) && low >= 0xDC00 && low <= 0xDFFF) {
              cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
            } else {
              p_ = save;
            }
          }
          // A lone surrogate cannot be UTF-8: use the replacement character.
          if (cp >= 0xD800 && cp <= 0xDFFF) cp = 0xFFFD;
          appendUtf8(out, cp);
          break;
        }
        default: return false;
      }
    }
    return false;
  }

  bool parseArray(Value& out, int depth) {
    ++p_;
    out.type = Value::Type::Array;
    skipSpace();
    if (p_ < end_ && *p_ == ']') { ++p_; return true; }
    for (;;) {
      Value item;
      if (!parseValue(item, depth + 1)) return false;
      out.array.push_back(std::move(item));
      skipSpace();
      if (p_ == end_) return false;
      if (*p_ == ',') { ++p_; continue; }
      if (*p_ == ']') { ++p_; return true; }
      return false;
    }
  }

  bool parseObject(Value& out, int depth) {
    ++p_;
    out.type = Value::Type::Object;
    skipSpace();
    if (p_ < end_ && *p_ == '}') { ++p_; return true; }
    for (;;) {
      skipSpace();
      if (p_ == end_ || *p_ != '"') return false;
      std::string key;
      if (!parseString(key)) return false;
      skipSpace();
      if (p_ == end_ || *p_ != ':') return false;
      ++p_;
      Value item;
      if (!parseValue(item, depth + 1)) return false;
      out.object[key] = std::move(item);
      skipSpace();
      if (p_ == end_) return false;
      if (*p_ == ',') { ++p_; continue; }
      if (*p_ == '}') { ++p_; return true; }
      return false;
    }
  }
};

}  // namespace

const Value& Value::operator[](const std::string& key) const {
  if (type != Type::Object) return kNull;
  auto it = object.find(key);
  return it == object.end() ? kNull : it->second;
}

std::optional<std::string> Value::str() const {
  if (type != Type::String) return std::nullopt;
  return string;
}

std::optional<Value> parse(const std::string& text) {
  Value v;
  Parser parser(text);
  if (!parser.parseDocument(v)) return std::nullopt;
  return v;
}

std::string quote(const std::string& s) {
  static const char kHex[] = "0123456789abcdef";
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          out += "\\u00";
          out += kHex[c >> 4];
          out += kHex[c & 0xF];
        } else {
          out += static_cast<char>(c);
        }
    }
  }
  out += '"';
  return out;
}

}  // namespace json
