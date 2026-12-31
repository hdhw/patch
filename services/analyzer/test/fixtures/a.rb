# ruleid: ruby-sql-injection
User.where("name = '#{name}'")
# ok
User.where(name: name)
# ruleid: ruby-shell-injection
system("ls #{dir}")
# ok
system("ls", dir)
