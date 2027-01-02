// Typing - "typing..." with moving dots. names: who is typing, in a group.
function Typing({ names = [] }) {
  return (
    <span className="typing">
      {names.length > 0 && `${names.join(", ")} `}typing<i>.</i><i>.</i><i>.</i>
    </span>
  );
}

export default Typing;
