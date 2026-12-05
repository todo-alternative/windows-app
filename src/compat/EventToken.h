// WebView2.h includes <EventToken.h>, as the Windows SDK spells it. The
// llvm-mingw headers have it in lower case, which matters when building on
// Linux. Only used by build.sh.
#include <eventtoken.h>
