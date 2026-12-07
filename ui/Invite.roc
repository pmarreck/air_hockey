## Reading a match invite: a bare room code, or a link whose query names the
## room as `join`. Room codes are 22 characters of base64url, as the pairing
## server issues them and web/pairing.mjs checks them.
Invite :: [].{

	## The room named by `text`: the text itself when it is a room code,
	## otherwise the first `join` value in its query.
	room : Str -> Try(Str, [NoRoom])
	room = |text| {
		if valid(text) {
			return Ok(text)
		}
		# As in a URL: the fragment starts at the first `#`, and the query at
		# the first `?` before it.
		before_fragment = text.split_on("#").first() ?? ""
		fields = Str.join_with(before_fragment.split_on("?").drop_first(1), "?").split_on("&")
		match fields.keep_if(|field| field.starts_with("join=")).first() {
			Ok(field) => {
				candidate = field.drop_prefix("join=")
				if (valid(candidate)) Ok(candidate) else Err(NoRoom)
			}
			Err(_) => Err(NoRoom)
		}
	}
}

valid : Str -> Bool
valid = |text| {
	bytes = text.to_utf8()
	bytes.len() == 22 and bytes.keep_if(|b| !room_byte(b)).len() == 0
}

## Letters, digits, `-` and `_`.
room_byte : U8 -> Bool
room_byte = |b| (b >= 97 and b <= 122) or (b >= 65 and b <= 90) or (b >= 48 and b <= 57) or b == 45 or b == 95

expect Invite.room("abcdefghijklmnopqrstuv") == Ok("abcdefghijklmnopqrstuv")
expect Invite.room("https://table.example:9090/?join=abcdefghijklmnopqrstuv") == Ok("abcdefghijklmnopqrstuv")
expect Invite.room("https://table.example/?x=1&join=AbCdEfGhIjKlMnOpQrSt-_#top") == Ok("AbCdEfGhIjKlMnOpQrSt-_")
expect Invite.room("https://table.example/?join=abcdefghijklmnopqrstuv&join=zzzzzzzzzzzzzzzzzzzzzz") == Ok("abcdefghijklmnopqrstuv")
expect Invite.room("join=abcdefghijklmnopqrstuv") == Err(NoRoom)
expect Invite.room("https://table.example/?join=short") == Err(NoRoom)
expect Invite.room("abcdefghijklmnopqrstu!") == Err(NoRoom)
expect Invite.room("https://table.example/#?join=abcdefghijklmnopqrstuv") == Err(NoRoom)
expect Invite.room("") == Err(NoRoom)
