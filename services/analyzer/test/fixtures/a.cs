class A {
  void F(string id, SqlConnection c) {
    // ruleid: csharp-sql-injection
    var x = new SqlCommand("select * from t where id = " + id, c);
    // ok
    var y = new SqlCommand("select 1", c);
  }
}
