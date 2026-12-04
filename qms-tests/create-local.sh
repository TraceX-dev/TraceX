./tool-local.sh create-account user1 -f John -l Appleseed -p 1234
./tool-local.sh create-account user2 -f Kainin -l Dirak -p 1234
./tool-local.sh create-account user3 -f Cain -l Velasquez -p 1234
./tool-local.sh create-account user4 -f Armin -l Karmin -p 1234
./tool-local.sh create-account user_qara -f Qara -l Admin -p 1234

# Create init workspace
./tool-local.sh create-workspace init-ws-qms email:user1
./tool-local.sh configure init-ws-qms --enable=*
./tool-local.sh configure init-ws-qms --list

./tool-local.sh create-workspace sanity-ws-qms email:user1

# Create the workspace documents are exported to by export-to-workspace tests.
# create-workspace does not make the owner a member; exporting requires the Owner role in the target
./tool-local.sh create-workspace export-target-ws-qms email:user1
./tool-local.sh configure export-target-ws-qms --enable=*
./tool-local.sh set-user-role user1 export-target-ws-qms OWNER
