-- 0.3 phase 7 (decision 0029): a person links Bale by sending a short code to the company's bot; codes are stored hashed and expire,
-- and wrong codes from one chat are counted so guessing stops.

CREATE TABLE bale_links (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  code_hash CHAR(64) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY bale_links_hash (code_hash),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE bale_link_tries (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  chat_id VARCHAR(32) NOT NULL,
  at VARCHAR(32) NOT NULL,
  KEY bale_link_tries_chat (chat_id, at)
);
