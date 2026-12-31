package main

func f(db *sql.DB, id string, paths []string) {
	// ruleid: go-sql-injection
	db.Query(fmt.Sprintf("select * from t where id = %s", id))
	// ok
	db.Query("select * from t where id = $1", id)
	// ruleid: go-shell-injection
	exec.Command("sh", "-c", id)
	// ok
	exec.Command("ls", id)
	// ruleid: go-tls-verification-off
	c := &tls.Config{InsecureSkipVerify: true}
	for _, p := range paths {
		f, _ := os.Open(p)
		// ruleid: go-defer-in-loop
		defer f.Close()
	}
}
