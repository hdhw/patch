class A {
  void f(Statement s, String id, InputStream in) throws Exception {
    // ruleid: java-sql-injection
    s.executeQuery("select * from t where id = " + id);
    // ok
    s.executeQuery("select 1");
    // ruleid: java-command-injection
    Runtime.getRuntime().exec("ping " + id);
    ObjectInputStream o = new ObjectInputStream(in);
    // ruleid: java-unsafe-deserialization
    o.readObject();
  }
}
