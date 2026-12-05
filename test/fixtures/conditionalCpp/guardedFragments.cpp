#define DECLARE(type, name)
struct Reader {
  DECLARE(const int &, input)
#if FEATURE
  int read();
#endif
  int next;
};
using Number =
#if FEATURE
  unsigned;
#else
  int;
#endif
template<bool> struct Enabled {};
using Flag = Enabled<true
#if FEATURE
  && false
#endif
>;
#define REGION if (true)
void save(int, int);
void work() {
  REGION {
    save(0,
#if FEATURE
      1
#else
      2
#endif
    );
  }
}
