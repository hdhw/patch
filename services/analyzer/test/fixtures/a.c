void f(char *s) {
  char b[8];
  // ruleid: c-unbounded-copy
  strcpy(b, s);
  // ok
  strcpy(b, "ok");
  // ruleid: c-unbounded-copy
  sprintf(b, "%s", s);
  // ok
  snprintf(b, sizeof b, "%s", s);
}
